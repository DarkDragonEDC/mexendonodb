import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import dotenv from 'dotenv';
dotenv.config({ path: 'server/.env' });

import { ITEMS, ALL_RUNE_TYPES, RUNES_BY_CATEGORY, ITEM_LOOKUP } from '../shared/items.js';
import { CHEST_DROP_TABLE } from '../shared/chest_drops.js';
import { INITIAL_SKILLS, calculateNextLevelXP } from '../shared/skills.js';
import { InventoryManager } from './managers/InventoryManager.js';
import { ActivityManager } from './managers/ActivityManager.js';
import { CombatManager } from './managers/CombatManager.js';
import { MarketManager } from './managers/MarketManager.js';
import { DungeonManager } from './managers/DungeonManager.js';
import { CrownsManager } from './managers/CrownsManager.js';
import { AdminManager } from './managers/AdminManager.js';
import { DailyRewardManager } from './managers/DailyRewardManager.js';
import { TradeManager } from './managers/TradeManager.js';
import { pruneState, hydrateState } from './utils/statePruner.js';

const getSupabase = () => {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_KEY;
    if (!url || !key) {
        console.warn("[DB] Missing SUPABASE_URL or SUPABASE_KEY env vars");
        return createClient('https://dummy.supabase.co', 'dummy-key');
    }
    return createClient(url, key);
};

export class GameManager {
    constructor(supabase) {
        this.supabase = supabase || getSupabase();
        this.inventoryManager = new InventoryManager(this);
        this.activityManager = new ActivityManager(this);
        this.combatManager = new CombatManager(this);
        this.marketManager = new MarketManager(this);
        this.dungeonManager = new DungeonManager(this);
        this.crownsManager = new CrownsManager(this);
        this.adminManager = new AdminManager(this);
        this.dailyRewardManager = new DailyRewardManager(this);
        this.tradeManager = new TradeManager(this);
        this.userLocks = new Map(); // userId -> Promise (current task)
        this.cache = new Map(); // charId -> character object
        this.dirty = new Set(); // set of charIds that need persisting
        this.globalStats = { total_market_tax: 0 };

        // Load Global Stats initially
        this.loadGlobalStats().catch(e => console.warn("[DB] Initial global stats load failed", e));

        // Periodic Persistence Loop (Every 60 seconds)
        setInterval(async () => {
            try {
                await this.flushDirtyCharacters();
                await this.loadGlobalStats(); // Keep global stats in sync
            } catch (err) {
                console.error('[DB] Error in periodic flush loop:', err);
            }
        }, 60000);
    }

    async loadGlobalStats() {
        try {
            const { data, error } = await this.supabase
                .from('global_stats')
                .select('*')
                .eq('id', 1)
                .single();

            if (!error && data) {
                this.globalStats = {
                    total_market_tax: Number(data.total_market_tax) || 0
                };
            }
        } catch (err) {
            console.error('[DB] Error loading global stats:', err);
        }
    }

    async updateGlobalTax(amount) {
        if (!amount || amount <= 0) return;

        try {
            if (!this.globalStats) {
                this.globalStats = { total_market_tax: 0 };
            }
            this.globalStats.total_market_tax += Math.floor(amount);

            // Notify all clients IMMEDIATELY for real-time feel
            if (this.onGlobalStatsUpdate) {
                this.onGlobalStatsUpdate(this.globalStats);
            }

            // Persist to DB in the background
            const { error } = await this.supabase.rpc('increment_global_tax', { amount: Math.floor(amount) });

            if (error) {
                await this.supabase
                    .from('global_stats')
                    .update({
                        total_market_tax: this.globalStats.total_market_tax,
                        updated_at: new Date().toISOString()
                    })
                    .eq('id', 1);
            }
        } catch (err) {
            console.error('[DB] Error updating global tax:', err);
        }
    }

    async flushDirtyCharacters() {
        if (this.dirty.size === 0) return;
        console.log(`[DB] Periodic flush for ${this.dirty.size} characters...`);
        const ids = Array.from(this.dirty);
        for (const id of ids) {
            await this.persistCharacter(id);
        }
    }

    async executeLocked(userId, task) {
        if (!userId) return await task();

        // Get current lock for this user (or a resolved Promise if none)
        const currentLock = this.userLocks.get(userId) || Promise.resolve();

        // Create the next lock that waits for the previous one
        const nextLock = currentLock.then(async () => {
            try {
                return await task();
            } catch (err) {
                console.error(`[LOCK] Error executing task for user ${userId}:`, err);
                throw err;
            }
        }).finally(() => {
            // If this is the last lock in the queue, clear the Map
            if (this.userLocks.get(userId) === nextLock) {
                this.userLocks.delete(userId);
            }
        });

        this.userLocks.set(userId, nextLock);
        return nextLock;
    }

    isLocked(userId) {
        return this.userLocks.has(userId);
    }

    getMaxIdleTime(char) {
        const isPremium = char.state?.isPremium || char.state?.membership?.active;
        return (isPremium ? 12 : 8) * 60 * 60 * 1000;
    }

    calculateHash(state) {
        try {
            if (!state) return '';
            return crypto.createHash('md5').update(JSON.stringify(state)).digest('hex');
        } catch (err) {
            console.error(`[HASH-ERROR] Failed to calculate hash:`, err);
            return 'error-' + Date.now();
        }
    }

    async getCharacter(userId, characterId = null, catchup = false, bypassCache = false) {
        // Try Cache first
        if (characterId && this.cache.has(characterId) && !bypassCache) {
            // console.log(`[CACHE] Hit for ${characterId}`);
            const cachedChar = this.cache.get(characterId);

            // CRITICAL: Even if it's a cache hit, if catchup is requested, we MUST run it
            // if the character has been 'idle' in the cache.
            if (catchup && (cachedChar.current_activity || cachedChar.state?.combat || cachedChar.state?.dungeon)) {
                // Continue to catchup logic below instead of returning immediately
            } else {
                return cachedChar;
            }
        }

        // query = this.supabase.from('characters').select('*'); // OLD

        let charData = null;

        if (characterId) {
            // Parallel Fetching for Performance
            const [
                { data: core, error: errCore },
                { data: stats, error: errStats },
                { data: skills, error: errSkills },
                { data: inventory, error: errInv },
                { data: equipment, error: errEquip },
                { data: runes, error: errRunes },
                { data: activity, error: errAct },
                { data: combat, error: errCom },
                { data: dungeon, error: errDun },
                { data: buffs, error: errBuffs },
                { data: notifications, error: errNotif },
                { data: titles, error: errTitles },
                { data: transactions, error: errTrans }
            ] = await Promise.all([
                this.supabase.from('characters_v2').select('*').eq('id', characterId).single(),
                this.supabase.from('character_stats').select('*').eq('character_id', characterId).single(),
                this.supabase.from('character_skills').select('*').eq('character_id', characterId),
                this.supabase.from('character_inventory').select('*').eq('character_id', characterId),
                this.supabase.from('character_equipment').select('*').eq('character_id', characterId),
                this.supabase.from('character_runes').select('*').eq('character_id', characterId),
                this.supabase.from('character_activity').select('*').eq('character_id', characterId).maybeSingle(),
                this.supabase.from('character_combat').select('*').eq('character_id', characterId).maybeSingle(),
                this.supabase.from('character_dungeon').select('*').eq('character_id', characterId).maybeSingle(),
                // New Tables
                this.supabase.from('character_buffs').select('*').eq('character_id', characterId),
                this.supabase.from('character_notifications').select('*').eq('character_id', characterId).order('created_at', { ascending: false }).limit(20),
                this.supabase.from('character_titles').select('*').eq('character_id', characterId),
                this.supabase.from('character_transactions').select('*').eq('character_id', characterId).order('created_at', { ascending: false }).limit(20)
            ]);

            if (errCore) {
                if (errCore.code === 'PGRST116') return null; // Not found
                throw errCore;
            }

            charData = { ...core };

            console.log('[DEBUG-LOAD] Core data:', { silver: core.silver, crowns: core.crowns, membership_tier: core.membership_tier, health: core.health });

            // Reconstruct STATE object for backward compatibility
            charData.state = {
                skills: {},
                inventory: {},
                equipment: {},
                stats: {
                    str: core.stat_str || 0,
                    agi: core.stat_agi || 0,
                    int: core.stat_int || 0
                },
                // Direct values for client compatibility
                silver: Number(core.silver || 0),
                crowns: Number(core.crowns || 0),
                health: Number(core.health || 100),
                wallet: { silver: Number(core.silver || 0), crowns: Number(core.crowns || 0) },
                createdAt: core.created_at, // Map for client usage
                isIronman: core.is_ironman,
                // Membership
                membership: {
                    active: core.membership_tier && core.membership_expires_at ? new Date(core.membership_expires_at).getTime() > Date.now() : false,
                    tier: core.membership_tier,
                    expiresAt: core.membership_expires_at ? new Date(core.membership_expires_at).getTime() : null,
                    startedAt: core.membership_started_at ? new Date(core.membership_started_at).getTime() : null
                },
                crownPurchases: core.crown_purchases || {}, // JSONB loaded directly
                // New Scalar Fields
                inventorySlots: core.inventory_slots || 20,
                extraInventorySlots: core.extra_inventory_slots || 0,
                daily_spin: {
                    total_spins: core.daily_spin_count || 0,
                    last_spin_date: core.last_daily_spin
                },
                cosmetics: {
                    frame: core.cosmetic_frame || 'wooden',
                    title: core.cosmetic_title || 'Novice'
                },
                pendingNameChange: core.pending_name_change || false,
                claims: core.claims || [],
                selectedTitle: core.selected_title || null,
                crownTransactions: [] // Will be populated below
            };

            // Map Stats (Counters only from character_stats)
            if (stats) {
                // Map explicit stats for client parity
                charData.state.stats.totalKills = Number(stats.total_kills || 0); // Moved from combat to stats
                charData.state.stats.dungeonsCleared = Number(stats.total_dungeons_completed || 0);
                charData.state.stats.playtime = Number(stats.playtime_seconds || 0);

                // Keep other stats in sync
                charData.state.stats.itemsGathered = Number(stats.total_items_gathered || 0);
                charData.state.stats.itemsCrafted = Number(stats.total_items_crafted || 0);
            }

            // Map Skills
            if (skills) {
                skills.forEach(s => {
                    charData.state.skills[s.skill_id] = { level: s.level, xp: s.xp };
                });
            }

            // Map Inventory
            if (inventory) {
                inventory.forEach(i => {
                    if (Number(i.stars || 0) > 0 || Number(i.quality || 0) > 0) {
                        charData.state.inventory[i.item_id] = {
                            stars: Number(i.stars || 0),
                            quality: Number(i.quality || 0),
                            amount: Number(i.quantity || 0)
                        };
                    } else {
                        charData.state.inventory[i.item_id] = Number(i.quantity || 0);
                    }
                });
            }

            // Map Transactions
            if (transactions) {
                charData.state.crownTransactions = transactions.map(t => ({
                    cost: t.amount < 0 ? Math.abs(t.amount) : undefined,
                    amount: t.amount > 0 ? t.amount : undefined,
                    type: t.type,
                    itemId: t.item_id,
                    source: t.source,
                    balanceAfter: t.balance_after,
                    timestamp: new Date(t.created_at).getTime()
                }));
            }

            // Map Equipment (Horizontal Table - Now JSONB)
            if (equipment && equipment.length > 0) {
                const e = equipment[0]; // Specific row for this character
                const eqState = charData.state.equipment;

                const mapSlot = (slotVal) => {
                    if (!slotVal) return null;
                    if (typeof slotVal === 'object') return slotVal;
                    return { id: slotVal, stars: 0, amount: 1, quality: 0 }; // Handle migration
                };

                if (e.slot_head) eqState.helmet = mapSlot(e.slot_head);
                if (e.slot_chest) eqState.chest = mapSlot(e.slot_chest);
                if (e.slot_boots) eqState.boots = mapSlot(e.slot_boots);
                if (e.slot_gloves) eqState.gloves = mapSlot(e.slot_gloves);
                if (e.slot_cape) eqState.cape = mapSlot(e.slot_cape);
                if (e.slot_mainhand) eqState.mainHand = mapSlot(e.slot_mainhand);
                if (e.slot_offhand) eqState.offHand = mapSlot(e.slot_offhand);

                // Tools
                if (e.slot_tool_pickaxe) eqState.tool_pickaxe = mapSlot(e.slot_tool_pickaxe);
                if (e.slot_tool_axe) eqState.tool_axe = mapSlot(e.slot_tool_axe);
                if (e.slot_tool_rod) eqState.tool_rod = mapSlot(e.slot_tool_rod);
                if (e.slot_tool_knife) eqState.tool_knife = mapSlot(e.slot_tool_knife);
                if (e.slot_tool_sickle) eqState.tool_sickle = mapSlot(e.slot_tool_sickle);
                if (e.slot_tool_pouch) eqState.tool_pouch = mapSlot(e.slot_tool_pouch);

                // Consumables
                if (e.slot_food) eqState.food = mapSlot(e.slot_food);
                if (e.slot_potion) eqState.potion = mapSlot(e.slot_potion);
            }

            // Map Runes (Complex: Client expects them embedded in equipment or separate? current logic suggests checking Item vs Rune)
            // Current client likely expects runes to be part of item stats BUT server stores them.
            // In the OLD state, runes were likely handled via Item Manager or separate structure?
            // Checking old code: runes were likely generic items or implicit.
            // WAIT: The normalized schema has a `character_runes` table for EQUIPPED runes on slots.
            // We need to attach these to the state if the client uses them.
            // Let's assume the client reads `state.runes` or we need to put them into `state.equipment_runes`?
            // Looking at `RunePanel.jsx` (not open but recalled), it likely reads from a specific place.
            // For now, let's put them in `state.runes` as a map: string (slot) -> runeId
            charData.state.runes = {};
            if (runes && runes.length > 0) {
                console.log(`[DB] Loading ${runes.length} runes for ${charData.name}`);
                const ABBREV_INV = {
                    'MET_REF': 'METAL_BAR_REFINER',
                    'ANIM_SKIN': 'ANIMAL_SKINNER',
                    'FIBER_HAR': 'FIBER_HARVESTER',
                    'HUNT_CRFT': 'HUNTER_CRAFTER',
                    'WARR_CRFT': 'WARRIOR_CRAFTER',
                    'MAGE_CRFT': 'MAGE_CRAFTER',
                    'PLANK_REF': 'PLANK_REFINER',
                    'CLOTH_REF': 'CLOTH_REFINER',
                    'LEATH_REF': 'LEATHER_REFINER',
                    'TOOL_CRFT': 'TOOL_CRAFTER',
                    'DISTIL': 'DISTILLATION'
                };
                runes.forEach(r => {
                    let slot = r.slot;
                    console.warn(`[DEBUG-RUNES] Processing raw slot from DB: "${slot}", id: ${r.rune_type}`);
                    Object.entries(ABBREV_INV).forEach(([short, long]) => {
                        slot = slot.replace(short, long);
                    });
                    console.warn(`[DEBUG-RUNES] Expand slot to: "${slot}"`);

                    charData.state.equipment[slot] = {
                        id: r.rune_type, // FIXED: use rune_type from DB
                        stars: r.stars || 0,
                        amount: 1,
                        quality: r.quality || 0
                    };
                });
            }
            charData.runesLoaded = true; // Mark as successfully loaded

            // Map Activity
            if (activity) {
                charData.current_activity = {
                    type: activity.activity_type,
                    item_id: activity.item_id || activity.target_id, // Fallback for transition
                    action: activity.activity_type, // Redundant but safe
                    started_at: activity.started_at,
                    initial_quantity: activity.initial_quantity,
                    actions_remaining: activity.actions_remaining,
                    time_per_action: activity.time_per_action || 3
                };
                charData.activity_started_at = activity.started_at;
            }

            // Map Combat
            if (combat) {
                charData.state.combat = {
                    mobId: combat.mob_id,
                    mobName: combat.mob_name,
                    mobHealth: combat.mob_health,
                    mobMaxHealth: combat.mob_max_health,
                    next_attack_at: combat.next_attack_at ? new Date(combat.next_attack_at).getTime() : 0,
                    mob_next_attack_at: combat.mob_next_attack_at ? new Date(combat.mob_next_attack_at).getTime() : 0
                };
            }

            // Map Dungeon
            if (dungeon) {
                charData.state.dungeon = {
                    id: dungeon.dungeon_id,
                    dungeonId: dungeon.dungeon_id,
                    tier: dungeon.tier || 1,
                    active: dungeon.active || false,
                    status: dungeon.status, // WALKING, FIGHTING, COMPLETED
                    wave: dungeon.wave,
                    maxWaves: dungeon.max_waves,
                    max_waves: dungeon.max_waves,
                    wave_started_at: dungeon.wave_started_at ? new Date(dungeon.wave_started_at).getTime() : null,
                    started_at: dungeon.started_at ? new Date(dungeon.started_at).toISOString() : null,
                    // Automation
                    autoRepeat: dungeon.auto_repeat || false,
                    timeLeft: dungeon.time_left || 0,
                    repeatCount: dungeon.repeat_count || 0,
                    initialRepeats: dungeon.initial_repeats || 0,
                    activeMob: dungeon.active_mob || null,
                    rewards: dungeon.rewards || { xp: 0, items: [] },
                    message: dungeon.message || null,
                    // Check if state JSON has lootLog
                    lootLog: dungeon.state?.lootLog || []
                };
            }

            // Notifications/Claims (Empty for now, store in memory or new table if needed)
            // Notifications
            charData.state.notifications = [];
            if (notifications) {
                // Map DB columns to client state
                charData.state.notifications = notifications.map(n => ({
                    id: n.legacy_id ? Number(n.legacy_id) : n.id, // Handle legacy numeric IDs
                    type: n.type,
                    message: n.message,
                    read: n.read,
                    timestamp: new Date(n.created_at).getTime()
                }));
            }

            // Buffs
            charData.state.active_buffs = {};
            if (buffs) {
                buffs.forEach(b => {
                    charData.state.active_buffs[b.buff_id] = {
                        value: b.value,
                        expiresAt: b.expires_at ? new Date(b.expires_at).getTime() : null,
                        source: b.source,
                        xpBonus: b.xp_bonus || 0,
                        speedBonus: b.speed_bonus || 0
                    };
                });
            }

            // Titles
            charData.state.unlockedTitles = [];
            if (titles) {
                charData.state.unlockedTitles = titles.map(t => t.title_id);
            }

            // Claims - still memory/logic based mainly, but strictly could be robust. 
            // For now, leave empty or calculate based on logic.
            // (Successfully loaded from DB in early stage)

        } else {
            // Fallback for user_id lookup (First Load)
            if (!userId) throw new Error("userId is required when characterId is not provided");

            // First, find the character ID for this user
            const { data: userChars } = await this.supabase
                .from('characters_v2')
                .select('id')
                .eq('user_id', userId)
                .limit(1)
                .maybeSingle();

            if (userChars) {
                // Recursively call with the found ID to trigger full load
                return this.getCharacter(userId, userChars.id, catchup, bypassCache);
            }
            // No character found
            return null;
        }

        const data = charData; // Mapping to old variable name for rest of function logic



        // No initial skills/inventory needed as tables are empty implies defaults in code? 
        // OR we should insert 0 level skills?
        // Code in getCharacter handles missing skills by adding them to state. 
        // But for cleaner DB, we could insert them.
        if (charData) {
            this.cache.set(charData.id, charData);
        }

        return charData;
    }

    async processBatchActions(char, quantity) {
        const { type } = char.current_activity;
        const item = ITEM_LOOKUP[char.current_activity.item_id];
        if (!item) {
            console.warn(`[OFFLINE-FAIL] Item lookup failed for ${char.current_activity.item_id} during batch processing. Qty: ${quantity}`);
            return { processed: 0, itemsGained: {}, xpGained: {} };
        }

        const invBefore = char.state.inventory[item.id] || 0;
        // FIX: Robust logging for inventory values to detect [object Object] issues
        const logInvAfter = (invBefore && typeof invBefore === 'object') ? JSON.stringify(invBefore) : invBefore;
        console.log(`[BATCH] Starting ${quantity}x ${type} for ${item.id}. Inv before: ${logInvAfter}`);

        let processed = 0;
        let leveledUp = false;
        const itemsGained = {};
        const xpGained = {};

        let stopReason = null;

        for (let i = 0; i < quantity; i++) {
            let result = null;
            switch (type) {
                case 'GATHERING': result = await this.activityManager.processGathering(char, item); break;
                case 'REFINING': result = await this.activityManager.processRefining(char, item); break;
                case 'CRAFTING': result = await this.activityManager.processCrafting(char, item); break;
            }

            if (result && !result.error) {
                processed++;
                if (result.leveledUp) leveledUp = true;
                if (result.itemGained) {
                    itemsGained[result.itemGained] = (itemsGained[result.itemGained] || 0) + (result.amountGained || 1);
                }
                if (result.xpGained) {
                    const stats = this.inventoryManager.calculateStats(char);
                    const globalBonus = stats.globals?.xpYield || 0;
                    const catBonus = stats.xpBonus?.[type] || 0; // type is 'GATHERING', 'REFINING', etc.

                    const finalXp = Math.floor(result.xpGained * (1 + (globalBonus + catBonus) / 100));
                    xpGained[result.skillKey] = (xpGained[result.skillKey] || 0) + finalXp;
                }
            } else {
                stopReason = result?.error || "Stopped Early";
                break;
            }
        }

        if (processed > 0) {
            const timePerAction = char.current_activity?.time_per_action || 3;
            char.current_activity.actions_remaining -= processed;
            // Advance next_action_at to be in sync with the end of processed time
            if (char.current_activity) {
                const timeProcessedMs = processed * timePerAction * 1000;
                char.current_activity.next_action_at = (char.current_activity.next_action_at || Date.now()) + timeProcessedMs;
            }

            if (char.current_activity.actions_remaining <= 0) {
                char.current_activity = null;
                char.activity_started_at = null;
            }

            const invAfter = char.state.inventory[item.id] || 0;
            console.log(`[BATCH] Finished ${processed}/${quantity} ${type}. Inv after: ${invAfter}`);
            return { processed, leveledUp, itemsGained, xpGained, totalTime: processed * timePerAction, stopReason };
        }

        return { processed: 0, leveledUp: false, itemsGained: {}, xpGained: {}, totalTime: 0, stopReason };
    }

    async processBatchCombat(char, rounds) {
        let kills = 0;
        let combatXp = 0;
        let silverGained = 0;
        const itemsGained = {};
        let died = false;
        let foodConsumed = 0;

        const stats = this.inventoryManager.calculateStats(char);
        const atkSpeed = Number(stats.attackSpeed) || 1000;
        const monsterName = char.state.combat?.mobName || "Unknown Monster";

        // FIX: Start simulation from the time the character was last saved (logout time), 
        // not from the beginning of the entire combat session.
        const startTime = char.last_saved ? new Date(char.last_saved).getTime() : Date.now();

        let roundsProcessed = 0;
        for (let i = 0; i < rounds; i++) {
            roundsProcessed = i + 1;
            // Simulated current time for this round
            const currentTime = startTime + (i * atkSpeed);

            // Check food before each round
            const foodResult = this.processFood(char);
            if (foodResult.used) foodConsumed += foodResult.amount;

            const result = await this.combatManager.processCombatRound(char, currentTime);
            if (!result || !char.state.combat) {
                if (!char.state.combat && char.state.health <= 0) died = true;
                break;
            }

            if (result.details) {
                if (result.details.victory) {
                    kills++;
                    combatXp += result.details.xpGained || 0;
                    silverGained += result.details.silverGained || 0;
                    if (result.details.lootGained) {
                        result.details.lootGained.forEach(itemId => {
                            itemsGained[itemId] = (itemsGained[itemId] || 0) + 1;
                        });
                    }

                    // FIX: Reset Mob Health for next fight
                    if (char.state.combat) {
                        char.state.combat.mobHealth = char.state.combat.mobMaxHealth || 100;
                    }

                    // FIX: Simulate Respawn Delay (1000ms)
                    // We skip 'N' rounds equivalent to 1s of time
                    // rounds = totalTime / atkSpeed
                    const roundsToSkip = Math.ceil(1000 / atkSpeed);
                    i += roundsToSkip;
                }
            }
        }

        // Hard limit cleanup
        const maxIdleMs = this.getMaxIdleTime(char);
        if ((roundsProcessed * atkSpeed) > maxIdleMs) {
            console.log(`[CATCHUP] Hard limit reached for ${char.name} in Combat. Clearing combat.`);
            delete char.state.combat;
        }

        // Sync next_attack_at and mob_next_attack_at to avoid instant attacks on login
        if (char.state.combat) {
            const totalTimeMs = roundsProcessed * atkSpeed;
            char.state.combat.next_attack_at = startTime + totalTimeMs;
            // Ensure mob is also synced
            if (char.state.combat.mob_next_attack_at < char.state.combat.next_attack_at) {
                char.state.combat.mob_next_attack_at = char.state.combat.next_attack_at + 500;
            }
        }

        return {
            processedRounds: roundsProcessed,
            kills,
            xpGained: { COMBAT: combatXp },
            silverGained,
            itemsGained,
            died,
            foodConsumed,
            totalTime: (roundsProcessed * atkSpeed) / 1000,
            monsterName
        };
    }

    async processBatchDungeon(char, seconds) {
        let remainingSeconds = seconds;
        const itemsGained = {};
        const xpGained = {};
        let dungeonsTotalCleared = 0;
        let died = false;

        let virtualNow = Date.now() - (seconds * 1000);

        while (remainingSeconds >= 1 && char.state.dungeon && !died) {
            const dungeonState = char.state.dungeon;

            // Optimization: If WALKING, skip as much as possible
            if (dungeonState.status === 'WALKING' && dungeonState.wave_started_at) {
                const waveDuration = 60 * 1000;
                const waveElapsed = virtualNow - new Date(dungeonState.wave_started_at).getTime();
                const msLeft = waveDuration - waveElapsed;
                const secondsLeftInWave = Math.ceil(msLeft / 1000);

                if (secondsLeftInWave > 0) {
                    const skip = Math.min(remainingSeconds, secondsLeftInWave, 10); // Skip up to 10s or wave end
                    if (skip > 1) {
                        virtualNow += (skip * 1000);
                        remainingSeconds -= skip;
                        // We don't call processDungeonTick here, but we need to let it trigger the next wave if skip hits the end
                        if (skip < secondsLeftInWave) continue;
                    }
                }
            }

            const result = await this.dungeonManager.processDungeonTick(char, virtualNow);

            // Time consumption
            virtualNow += 1000;
            remainingSeconds -= 1;

            const foodResult = this.processFood(char);

            if (result && result.dungeonUpdate) {
                const status = result.dungeonUpdate.status;
                if (status === 'COMPLETED') {
                    dungeonsTotalCleared++;
                    const rewards = result.dungeonUpdate.rewards;
                    if (rewards) {
                        xpGained['DUNGEONEERING'] = (xpGained['DUNGEONEERING'] || 0) + (rewards.xp || 0);
                        if (rewards.items) {
                            rewards.items.forEach(itemStr => {
                                const match = itemStr.match(/^(\d+)x (.+)$/);
                                if (match) {
                                    const qty = parseInt(match[1]);
                                    const id = match[2];
                                    itemsGained[id] = (itemsGained[id] || 0) + qty;
                                } else {
                                    itemsGained[itemStr] = (itemsGained[itemStr] || 0) + 1;
                                }
                            });
                        }
                    }
                } else if (status === 'FAILED') {
                    died = true;
                }
            }
        }

        return {
            totalTime: seconds - remainingSeconds,
            itemsGained,
            xpGained,
            dungeonsTotalCleared,
            died
        };
    }

    removeFromCache(charId) {
        this.cache.delete(charId);
        this.dirty.delete(charId);
    }

    markDirty(charId) {
        this.dirty.add(charId);
    }

    async persistCharacter(charId) {
        if (!this.dirty.has(charId)) {
            return;
        }
        const char = this.cache.get(charId);
        if (!char) return;

        // --- Optimistic Locking Check ---
        // Fetch current last_saved from DB (characters_v2 now)
        const { data: remote, error: fetchError } = await this.supabase
            .from('characters_v2')
            .select('last_saved')
            .eq('id', charId)
            .single();

        if (!fetchError && remote && char.last_saved) {
            const dbTime = new Date(remote.last_saved).getTime();
            const cacheTime = new Date(char.last_saved).getTime();

            if (dbTime > cacheTime) {
                console.warn(`[DB] PERSISTENCE CONFLICT for ${char.name}! DB has newer data (${remote.last_saved}) than Cache (${char.last_saved}). Aborting save and clearing stale cache.`);
                this.dirty.delete(charId);
                this.cache.delete(charId);
                return;
            }
        }

        // console.log(`[DB] Persisting character ${char.name} (${charId})`);
        const saveTime = new Date().toISOString();

        // 1. Update Core (characters_v2) including Stats
        const { error: errCore } = await this.supabase
            .from('characters_v2')
            .update({
                silver: char.state.wallet.silver,
                crowns: char.state.wallet.crowns,
                stat_str: char.state.stats.str,
                stat_agi: char.state.stats.agi,
                stat_int: char.state.stats.int,
                last_saved: saveTime,

                // Membership
                membership_tier: char.state.membership?.tier,
                membership_expires_at: char.state.membership?.expiresAt ? new Date(char.state.membership.expiresAt).toISOString() : null,
                membership_started_at: char.state.membership?.startedAt ? new Date(char.state.membership.startedAt).toISOString() : null,

                // Crown History Aggregate
                crown_purchases: char.state.crownPurchases || {},

                // New Scalar Fields
                inventory_slots: char.state.inventorySlots,
                extra_inventory_slots: char.state.extraInventorySlots,
                daily_spin_count: char.state.daily_spin?.total_spins || 0,
                last_daily_spin: char.state.daily_spin?.last_spin_date,
                cosmetic_frame: char.state.cosmetics?.frame,
                cosmetic_title: char.state.cosmetics?.title,
                pending_name_change: char.state.pendingNameChange,
                health: char.state.health || 0,
                claims: char.state.claims || [],
                selected_title: char.state.selectedTitle || null
            })
            .eq('id', charId);

        if (errCore) console.error(`[DB] Error saving core for ${char.name}:`, errCore);

        // 2. Upsert Skills (Batch)
        // Convert map to array
        const skillsToUpsert = Object.entries(char.state.skills).map(([name, data]) => ({
            character_id: charId,
            skill_id: name,
            level: data.level,
            xp: data.xp
        }));
        if (skillsToUpsert.length > 0) {
            const { error: errSkills } = await this.supabase.from('character_skills').upsert(skillsToUpsert, { onConflict: 'character_id, skill_id' });
            if (errSkills) console.error(`[DB] Error saving skills for ${char.name}:`, errSkills);
        }

        // 3. Upsert Inventory (Batch)
        // Only upsert items that have quantity > 0
        const inventoryToUpsert = Object.entries(char.state.inventory).map(([itemId, qty]) => {
            const isObj = typeof qty === 'object' && qty !== null;
            return {
                character_id: charId,
                item_id: itemId,
                quantity: isObj ? (qty.amount || qty.qty || 0) : qty,
                quality: isObj ? (qty.quality || 0) : 0,
                stars: isObj ? (qty.stars || 0) : 0
            };
        }).filter(i => i.quantity > 0);

        if (inventoryToUpsert.length > 0) {
            const { error: errInv } = await this.supabase.from('character_inventory').upsert(inventoryToUpsert, { onConflict: 'character_id, item_id, quality, stars' });
            if (errInv) console.error(`[DB] Error saving inventory for ${char.name}:`, errInv);
        }

        // 4. Upsert Equipment
        // Single row per character
        const equipState = char.state.equipment;
        const equipmentData = {
            character_id: charId,
            character_name: char.name,
            slot_head: equipState.helmet || equipState.head || null,
            slot_chest: equipState.chest || null,
            slot_boots: equipState.boots || null,
            slot_gloves: equipState.gloves || null,
            slot_cape: equipState.cape || null,
            slot_mainhand: equipState.mainHand || null,
            slot_offhand: equipState.offHand || null,
            slot_tool_pickaxe: equipState.tool_pickaxe || null,
            slot_tool_axe: equipState.tool_axe || null,
            slot_tool_rod: equipState.tool_rod || null,
            slot_tool_knife: equipState.tool_knife || null,
            slot_tool_sickle: equipState.tool_sickle || null,
            slot_tool_pouch: equipState.tool_pouch || null,
            slot_food: equipState.food || null,
            slot_potion: equipState.potion || null
        };

        const { error: errEquip } = await this.supabase.from('character_equipment').upsert(equipmentData);
        if (errEquip) console.error(`[DB] Error saving equipment for ${char.name}:`, errEquip);

        // 5. Upsert Runes
        if (char.state.runes) {
            // This is tricky because the schema expects 'rune_type' which we might not have directly in the simple map
            // The simple map is slot -> runeId. 
            // We probably need to lookup the rune item to get its type/tier/stars?
            // For now, if we lack data, we might skip or do best effort.
            // Actually, if we are just persisting ID -> Slot, we might need to rethink `character_runes`.
            // BUT, `character_runes` has `rune_type`, `tier` etc. 
            // If we only have `runeId` (which might be 'T1_RUNE_...'), we can parse it.

            const runesToUpsert = [];
            // Extract runes from equipment object (keys starting with rune_)
            for (const [key, val] of Object.entries(char.state.equipment)) {
                if (key.startsWith('rune_') && val) {
                    const isObj = typeof val === 'object' && val !== null;
                    runesToUpsert.push({
                        character_id: charId,
                        character_name: char.name,
                        rune_type: isObj ? val.id : val, // Correct column name
                        stars: isObj ? (val.stars || 0) : 0,
                        quality: isObj ? (val.quality || 0) : 0,
                        slot: key,
                        is_equipped: true
                    });
                }
            }

            if (runesToUpsert.length > 0) {
                // We might duplicate if we don't handle IDs. 
                // Since we don't track rune unique IDs in `state.runes`, we might need to delete old ones for this slot?
                // Or we use Upsert if we have a PK. `character_runes` PK is UUID.
                // We should probably DELETE all equipped runes for this char and re-insert to avoid ghosts.
                await this.supabase.from('character_runes').delete().eq('character_id', charId).eq('is_equipped', true);
                const { error: errRunes } = await this.supabase.from('character_runes').insert(runesToUpsert);
                if (errRunes) console.error(`[DB] Error saving runes for ${char.name}:`, errRunes);
            }
        }

        // 6. Activity
        if (char.current_activity) {
            const { error: errAct } = await this.supabase.from('character_activity').upsert({
                character_id: charId,
                activity_type: char.current_activity.type,
                item_id: char.current_activity.item_id,
                started_at: char.activity_started_at,
                initial_quantity: char.current_activity.initial_quantity,
                actions_remaining: char.current_activity.actions_remaining,
                time_per_action: char.current_activity.time_per_action
            });
            if (errAct) console.error(`[DB] Error saving activity for ${char.name}:`, errAct);
        } else {
            // Clear activity if none
            await this.supabase.from('character_activity').delete().eq('character_id', charId);
        }

        // 7. Combat
        const combatState = char.state.combat || {};
        const totalKills = char.state.stats?.totalKills || 0;

        // We always upsert to save total_kills, even if not in active combat
        const { error: errCom } = await this.supabase.from('character_combat').upsert({
            character_id: charId,
            mob_id: combatState.mobId || null,
            mob_health: combatState.mobHealth || null,
            mob_max_health: combatState.mobMaxHealth || null,
            last_combat_at: saveTime
        });
        if (errCom) console.error(`[DB] Error saving combat for ${char.name}:`, errCom);

        // 9. Dungeon
        if (char.state.dungeon) {
            const { error: errDun } = await this.supabase.from('character_dungeon').upsert({
                character_id: charId,
                dungeon_id: char.state.dungeon.id || char.state.dungeon.dungeonId,
                tier: char.state.dungeon.tier || 1,
                active: char.state.dungeon.active || false,
                status: char.state.dungeon.status,
                wave: char.state.dungeon.wave,
                max_waves: char.state.dungeon.maxWaves || char.state.dungeon.max_waves,
                auto_repeat: char.state.dungeon.autoRepeat || false,
                time_left: char.state.dungeon.timeLeft || 0,
                repeat_count: char.state.dungeon.repeatCount || 0,
                initial_repeats: char.state.dungeon.initialRepeats || 0,
                active_mob: char.state.dungeon.activeMob || null,
                rewards: char.state.dungeon.rewards || {},
                message: char.state.dungeon.message || null,
                started_at: char.state.dungeon.started_at ? new Date(char.state.dungeon.started_at).toISOString() : null,
                wave_started_at: char.state.dungeon.wave_started_at ? new Date(char.state.dungeon.wave_started_at).toISOString() : null,
                updated_at: saveTime,
                state: { lootLog: char.state.dungeon.lootLog || [] } // Save lootLog inside JSONB
            });
            if (errDun) console.error(`[DB] Error saving dungeon for ${char.name}:`, errDun);
        } else {
            await this.supabase.from('character_dungeon').delete().eq('character_id', charId);
        }

        // 9.5 Runes (Equipped in equipment object)
        // CRITICAL SAFETY: Only persist runes if we are SURE they were loaded correctly.
        // Otherwise we might wipe existing runes with an empty list from a partial load.
        if (char.runesLoaded) {
            const ABBREV = {
                'METAL_BAR_REFINER': 'MET_REF',
                'ANIMAL_SKINNER': 'ANIM_SKIN',
                'FIBER_HARVESTER': 'FIBER_HAR',
                'HUNTER_CRAFTER': 'HUNT_CRFT',
                'WARRIOR_CRAFTER': 'WARR_CRFT',
                'MAGE_CRAFTER': 'MAGE_CRFT',
                'PLANK_REFINER': 'PLANK_REF',
                'CLOTH_REFINER': 'CLOTH_REF',
                'LEATHER_REFINER': 'LEATH_REF',
                'TOOL_CRAFTER': 'TOOL_CRFT',
                'DISTILLATION': 'DISTIL'
            };

            const runesToInsert = Object.entries(char.state.equipment)
                .filter(([slot, data]) => slot.startsWith('rune_') && data && data.id)
                .map(([slot, data]) => {
                    let shortSlot = slot;
                    Object.entries(ABBREV).forEach(([long, short]) => {
                        shortSlot = shortSlot.replace(long, short);
                    });

                    return {
                        character_id: charId,
                        character_name: char.name,
                        slot: shortSlot.substring(0, 16), // Ensure it fits
                        rune_type: data.id, // FIXED: use rune_type per DB schema
                        stars: data.stars || 0,
                        quality: data.quality || 0,
                        is_equipped: true
                    };
                });

            // Safe to delete and re-insert because we know state is valid
            await this.supabase.from('character_runes').delete().eq('character_id', charId);
            if (runesToInsert.length > 0) {
                console.log(`[DB] Saving ${runesToInsert.length} runes`);
                const { error: errRunes } = await this.supabase.from('character_runes').insert(runesToInsert);
                if (errRunes) {
                    console.error(`[DB] Error saving runes for ${char.name}:`, JSON.stringify(errRunes));
                }
            }
        } else {
            console.warn(`[DB] Skipping rune persistence for ${char.name} (runes not loaded/verified)`);
        }

        // 10. Buffs
        // Simplest strategy: Delete all for character and re-insert active ones.
        // Since we don't track UUIDs in state, upsert is hard without fetching first.
        if (char.state.active_buffs) {
            await this.supabase.from('character_buffs').delete().eq('character_id', charId);
            const buffsToInsert = Object.entries(char.state.active_buffs).map(([buffId, data]) => ({
                character_id: charId,
                buff_id: buffId,
                value: data.value,
                source: data.source,
                xp_bonus: data.xpBonus || 0,
                speed_bonus: data.speedBonus || 0,
                expires_at: data.expiresAt ? new Date(data.expiresAt).toISOString() : null
            }));
            if (buffsToInsert.length > 0) {
                const { error: errBuffs } = await this.supabase.from('character_buffs').insert(buffsToInsert);
                if (errBuffs) console.error(`[DB] Error saving buffs for ${char.name}:`, errBuffs);
            }
        }

        // 11. Notifications
        // We only persist the "latest" or unsaved ones? 
        // Actually, preventing duplicates is key. State has full list?
        // Usually, notifications are append-only.
        // Issue: if we re-save the whole list, we duplicate.
        // Solution: Only insert NEW notifications? 
        // Client ID strategy: We can use the 'id' if it's a valid UUID, otherwise generate one.
        // But the legacy JSON shows non-UUID IDs (timestamps).
        // Let's rely on a check-before-insert or Upsert if we can stable ID.
        // JSON IDs: 1770494856607.5151 (Timestamp + Random)
        // We should convert these to UUIDs or just NOT persist old ones if simpler?
        // Better: Delete all and re-insert top 20? 
        // Efficient way: Delete all for character, Insert current list (capped at 20).
        if (char.state.notifications && char.state.notifications.length > 0) {
            await this.supabase.from('character_notifications').delete().eq('character_id', charId);
            const notifsToInsert = char.state.notifications.slice(0, 30).map(n => ({
                character_id: charId,
                legacy_id: typeof n.id === 'number' ? n.id : null,
                type: n.type,
                message: n.message,
                read: n.read,
                created_at: n.timestamp ? new Date(n.timestamp).toISOString() : new Date().toISOString()
            }));
            const { error: errNotif } = await this.supabase.from('character_notifications').insert(notifsToInsert);
            if (errNotif) console.error(`[DB] Error saving notifications for ${char.name}:`, errNotif);
        }

        // 12. Titles
        if (char.state.unlockedTitles) {
            const titlesToInsert = char.state.unlockedTitles.map(t => ({
                character_id: charId,
                title_id: t
            }));
            if (titlesToInsert.length > 0) {
                const { error: errTitles } = await this.supabase.from('character_titles').upsert(titlesToInsert, { onConflict: 'character_id, title_id' });
                if (errTitles) console.error(`[DB] Error saving titles for ${char.name}:`, errTitles);
            }
        }

        // 12.5 Crown Transactions
        if (char.state.crownTransactions && char.state.crownTransactions.length > 0) {
            await this.supabase.from('character_transactions').delete().eq('character_id', charId);
            const transToInsert = char.state.crownTransactions.slice(0, 30).map(t => ({
                character_id: charId,
                type: t.type,
                amount: t.amount !== undefined ? t.amount : (t.cost ? -t.cost : 0),
                source: t.source,
                item_id: t.itemId,
                balance_after: t.balanceAfter,
                created_at: t.timestamp ? new Date(t.timestamp).toISOString() : new Date().toISOString()
            }));
            const { error: errTrans } = await this.supabase.from('character_transactions').insert(transToInsert);
            if (errTrans) console.error(`[DB] Error saving transactions for ${char.name}:`, errTrans);
        }

        // 13. Stats Update (Upsert)
        // We update stats with totals based on state
        if (char.state.stats) {
            const { error: errStats } = await this.supabase
                .from('character_stats')
                .upsert({
                    character_id: charId,
                    total_items_gathered: char.state.stats.itemsGathered || 0,
                    total_items_crafted: char.state.stats.itemsCrafted || 0,
                    total_dungeons_completed: char.state.stats.dungeonsCleared || 0,
                    total_kills: char.state.stats.totalKills || 0, // FIXED: Save here
                    playtime_seconds: char.state.stats.playtime || 0
                });
            if (errStats) console.error(`[DB] Error saving stats for ${char.name}:`, errStats);
        }

        // Update snapshot and clean dirty
        char.last_saved = saveTime;
        char.dbHash = this.calculateHash(char.state);
        this.dirty.delete(charId);
    }

    // Legacy syncWithDatabase removed/updated
    async syncWithDatabase(charId, userId = null) {
        // ... (Keep simpler logic or remove if optimistic locking is sufficient)
        return false;
    }

    async persistAllDirty() {
        if (this.dirty.size === 0) return;
        // console.log(`[DB] Persisting ${this.dirty.size} dirty characters...`);
        const promises = Array.from(this.dirty).map(id => this.persistCharacter(id));
        await Promise.all(promises);
    }

    async processBatchActions(char, quantity) {
        const { type } = char.current_activity;
        const item = ITEM_LOOKUP[char.current_activity.item_id];
        if (!item) {
            console.warn(`[OFFLINE-FAIL] Item lookup failed for ${char.current_activity.item_id} during batch processing. Qty: ${quantity}`);
            return { processed: 0, itemsGained: {}, xpGained: {} };
        }

        const invBefore = char.state.inventory[item.id] || 0;
        // FIX: Robust logging for inventory values to detect [object Object] issues
        const logInvAfter = (invBefore && typeof invBefore === 'object') ? JSON.stringify(invBefore) : invBefore;
        console.log(`[BATCH] Starting ${quantity}x ${type} for ${item.id}. Inv before: ${logInvAfter}`);

        let processed = 0;
        let leveledUp = false;
        const itemsGained = {};
        const xpGained = {};

        let stopReason = null;

        for (let i = 0; i < quantity; i++) {
            let result = null;
            switch (type) {
                case 'GATHERING': result = await this.activityManager.processGathering(char, item); break;
                case 'REFINING': result = await this.activityManager.processRefining(char, item); break;
                case 'CRAFTING': result = await this.activityManager.processCrafting(char, item); break;
            }

            if (result && !result.error) {
                processed++;
                if (result.leveledUp) leveledUp = true;
                if (result.itemGained) {
                    itemsGained[result.itemGained] = (itemsGained[result.itemGained] || 0) + (result.amountGained || 1);
                }
                if (result.xpGained) {
                    const stats = this.inventoryManager.calculateStats(char);
                    const globalBonus = stats.globals?.xpYield || 0;
                    const catBonus = stats.xpBonus?.[type] || 0; // type is 'GATHERING', 'REFINING', etc.

                    const finalXp = Math.floor(result.xpGained * (1 + (globalBonus + catBonus) / 100));
                    xpGained[result.skillKey] = (xpGained[result.skillKey] || 0) + finalXp;
                }
            } else {
                stopReason = result?.error || "Stopped Early";
                break;
            }
        }

        if (processed > 0) {
            const timePerAction = char.current_activity?.time_per_action || 3;
            char.current_activity.actions_remaining -= processed;
            // Advance next_action_at to be in sync with the end of processed time
            if (char.current_activity) {
                const timeProcessedMs = processed * timePerAction * 1000;
                char.current_activity.next_action_at = (char.current_activity.next_action_at || Date.now()) + timeProcessedMs;
            }

            if (char.current_activity.actions_remaining <= 0) {
                char.current_activity = null;
                char.activity_started_at = null;
            }

            const invAfter = char.state.inventory[item.id] || 0;
            console.log(`[BATCH] Finished ${processed}/${quantity} ${type}. Inv after: ${invAfter}`);
            return { processed, leveledUp, itemsGained, xpGained, totalTime: processed * timePerAction, stopReason };
        }

        return { processed: 0, leveledUp: false, itemsGained: {}, xpGained: {}, totalTime: 0, stopReason };
    }

    async processBatchCombat(char, rounds) {
        let kills = 0;
        let combatXp = 0;
        let silverGained = 0;
        const itemsGained = {};
        let died = false;
        let foodConsumed = 0;

        const stats = this.inventoryManager.calculateStats(char);
        const atkSpeed = Number(stats.attackSpeed) || 1000;
        const monsterName = char.state.combat?.mobName || "Unknown Monster";

        // FIX: Start simulation from the time the character was last saved (logout time), 
        // not from the beginning of the entire combat session.
        const startTime = char.last_saved ? new Date(char.last_saved).getTime() : Date.now();

        let roundsProcessed = 0;
        for (let i = 0; i < rounds; i++) {
            roundsProcessed = i + 1;
            // Simulated current time for this round
            const currentTime = startTime + (i * atkSpeed);

            // Check food before each round
            const foodResult = this.processFood(char);
            if (foodResult.used) foodConsumed += foodResult.amount;

            const result = await this.combatManager.processCombatRound(char, currentTime);
            if (!result || !char.state.combat) {
                if (!char.state.combat && char.state.health <= 0) died = true;
                break;
            }

            if (result.details) {
                if (result.details.victory) {
                    kills++;
                    combatXp += result.details.xpGained || 0;
                    silverGained += result.details.silverGained || 0;
                    if (result.details.lootGained) {
                        result.details.lootGained.forEach(itemId => {
                            itemsGained[itemId] = (itemsGained[itemId] || 0) + 1;
                        });
                    }

                    // FIX: Reset Mob Health for next fight
                    if (char.state.combat) {
                        char.state.combat.mobHealth = char.state.combat.mobMaxHealth || 100;
                    }

                    // FIX: Simulate Respawn Delay (1000ms)
                    // We skip 'N' rounds equivalent to 1s of time
                    // rounds = totalTime / atkSpeed
                    const roundsToSkip = Math.ceil(1000 / atkSpeed);
                    i += roundsToSkip;
                }
            }
        }

        // Hard limit cleanup
        const maxIdleMs = this.getMaxIdleTime(char);
        if ((roundsProcessed * atkSpeed) > maxIdleMs) {
            console.log(`[CATCHUP] Hard limit reached for ${char.name} in Combat. Clearing combat.`);
            delete char.state.combat;
        }

        // Sync next_attack_at and mob_next_attack_at to avoid instant attacks on login
        if (char.state.combat) {
            const totalTimeMs = roundsProcessed * atkSpeed;
            char.state.combat.next_attack_at = startTime + totalTimeMs;
            // Ensure mob is also synced
            if (char.state.combat.mob_next_attack_at < char.state.combat.next_attack_at) {
                char.state.combat.mob_next_attack_at = char.state.combat.next_attack_at + 500;
            }
        }

        return {
            processedRounds: roundsProcessed,
            kills,
            xpGained: { COMBAT: combatXp },
            silverGained,
            itemsGained,
            died,
            foodConsumed,
            totalTime: (roundsProcessed * atkSpeed) / 1000,
            monsterName
        };
    }

    async processBatchDungeon(char, seconds) {
        let remainingSeconds = seconds;
        const itemsGained = {};
        const xpGained = {};
        let dungeonsTotalCleared = 0;
        let died = false;

        let virtualNow = Date.now() - (seconds * 1000);

        while (remainingSeconds >= 1 && char.state.dungeon && !died) {
            const dungeonState = char.state.dungeon;

            // Optimization: If WALKING, skip as much as possible
            if (dungeonState.status === 'WALKING' && dungeonState.wave_started_at) {
                const waveDuration = 60 * 1000;
                const waveElapsed = virtualNow - new Date(dungeonState.wave_started_at).getTime();
                const msLeft = waveDuration - waveElapsed;
                const secondsLeftInWave = Math.ceil(msLeft / 1000);

                if (secondsLeftInWave > 0) {
                    const skip = Math.min(remainingSeconds, secondsLeftInWave, 10); // Skip up to 10s or wave end
                    if (skip > 1) {
                        virtualNow += (skip * 1000);
                        remainingSeconds -= skip;
                        // We don't call processDungeonTick here, but we need to let it trigger the next wave if skip hits the end
                        if (skip < secondsLeftInWave) continue;
                    }
                }
            }

            const result = await this.dungeonManager.processDungeonTick(char, virtualNow);

            // Time consumption
            virtualNow += 1000;
            remainingSeconds -= 1;

            const foodResult = this.processFood(char);

            if (result && result.dungeonUpdate) {
                const status = result.dungeonUpdate.status;
                if (status === 'COMPLETED') {
                    dungeonsTotalCleared++;
                    const rewards = result.dungeonUpdate.rewards;
                    if (rewards) {
                        xpGained['DUNGEONEERING'] = (xpGained['DUNGEONEERING'] || 0) + (rewards.xp || 0);
                        if (rewards.items) {
                            rewards.items.forEach(itemStr => {
                                const match = itemStr.match(/^(\d+)x (.+)$/);
                                if (match) {
                                    const qty = parseInt(match[1]);
                                    const id = match[2];
                                    itemsGained[id] = (itemsGained[id] || 0) + qty;
                                } else {
                                    itemsGained[itemStr] = (itemsGained[itemStr] || 0) + 1;
                                }
                            });
                        }
                    }
                } else if (status === 'FAILED') {
                    died = true;
                }
            }
        }

        return {
            totalTime: seconds - remainingSeconds,
            itemsGained,
            xpGained,
            dungeonsTotalCleared,
            died
        };
    }

    async createCharacter(userId, name, isIronman = false) {
        console.log(`[DEBUG] createCharacter start: ${name}`);
        // Check character limit using new table
        if (!this.supabase) throw new Error("Supabase client is not initialized in GameManager");
        console.log(`[DEBUG] Supabase client exists`);
        const { data: chars, error: countError } = await this.supabase
            .from('characters_v2')
            .select('id, is_ironman')
            .eq('user_id', userId);
        console.log(`[DEBUG] Chars count check done`);

        if (chars && chars.length >= 2) throw new Error("Character limit reached (max 2)");

        // Ensure only one of each mode
        if (chars) {
            const hasIronman = chars.some(c => c.is_ironman);
            const hasNormal = chars.some(c => !c.is_ironman);

            if (isIronman && hasIronman) throw new Error("You already have an Ironman character.");
            if (!isIronman && hasNormal) throw new Error("You already have a Normal character.");
        }

        // Check if name exists (case-insensitive) in new table
        const { data: existingChar, error: nameError } = await this.supabase
            .from('characters_v2')
            .select('id')
            .ilike('name', name.trim())
            .maybeSingle();

        if (existingChar) throw new Error("Character name already taken.");

        // 1. Insert into characters_v2
        console.log(`[DEBUG] Inserting character in DB...`);
        const { data: newChar, error } = await this.supabase
            .from('characters_v2')
            .insert({
                user_id: userId,
                name: name.trim(),
                silver: 0,
                crowns: 0,
                is_ironman: isIronman,
                stat_str: 0,
                stat_agi: 0,
                stat_int: 0,
                created_at: new Date().toISOString(),
                last_saved: new Date().toISOString()
            })
            .select('*')
            .single();

        if (error) {
            console.error(`[DEBUG] DB Insert Error:`, error);
            throw new Error(error.message);
        }

        console.log(`[DEBUG] New char inserted:`, newChar ? newChar.id : 'UNDEFINED');

        // 2. Initialize character_stats (empty counters)
        const { error: errStats } = await this.supabase.from('character_stats').insert({
            character_id: newChar.id,
            character_name: newChar.name,
            total_items_gathered: 0,
            total_items_crafted: 0,
            playtime_seconds: 0
        });

        if (errStats) console.error(`[DB] Failed to init stats for ${newChar.name}`, errStats);

        return newChar;
    }

    async deleteCharacter(userId, characterId) {
        // 1. Verify existence and ownership
        const { data: char, error: fetchError } = await this.supabase
            .from('characters_v2')
            .select('id, name')
            .eq('id', characterId)
            .eq('user_id', userId)
            .single();

        if (fetchError || !char) throw new Error("Character not found or access denied.");

        // 2. Cleanup related data (Market Listings)
        try {
            await this.supabase
                .from('market_listings')
                .delete()
                .eq('seller_id', userId)
                .eq('seller_name', char.name);
        } catch (e) {
            console.warn(`[DELETE] Failed to clear listings for ${char.name}`, e);
        }

        // 3. Delete from database
        const { error: deleteError } = await this.supabase
            .from('characters_v2')
            .delete()
            .eq('id', characterId)
            .eq('user_id', userId);

        if (deleteError) throw deleteError;

        // 4. Remove from cache
        this.removeFromCache(characterId);

        return { success: true };
    }

    async checkCharacterName(name) {
        if (!name) return false;
        const { count, error } = await this.supabase
            .from('characters_v2')
            .select('*', { count: 'exact', head: true })
            .ilike('name', name);

        if (error) {
            console.error("Error checking name:", error);
            return true; // Assume taken on error to be safe
        }
        return count > 0;
    }

    async getStatus(userId, catchup = false, characterId = null, bypassCache = false) {
        const char = await this.getCharacter(userId, characterId, catchup, bypassCache);
        if (!char) return { noCharacter: true };

        const stats = this.inventoryManager.calculateStats(char);

        const status = {
            character_id: char.id,
            user_id: char.user_id,
            name: char.name,
            state: char.state,
            calculatedStats: stats,
            current_activity: char.current_activity,
            activity_started_at: char.activity_started_at,
            dungeon_state: char.dungeon_state,
            offlineReport: char.offlineReport,
            globalStats: this.globalStats,
            serverTime: Date.now()
        };

        // Clear report from memory after it's been included in status once
        // (Wait, better but not enough if the client hasn't received it yet)
        // Let's stick to the explicit acknowledgment plan.
        return status;
    }

    async clearOfflineReport(userId, characterId) {
        const char = await this.getCharacter(userId, characterId);
        if (char) {
            char.offlineReport = null;
            // Note: If offlineReport is in its own column, we might need a direct update.
            // But if it's transient (not in state), then the server will just clear it from memory.
            // However, the user says it "opens with a farm that is not mine".
            // If it's stored in the 'state', we MUST clear it there.
        }
    }

    async runMaintenance() {
        const nowMs = Date.now();
        console.log(`[MAINTENANCE] Starting background cleanup (Dynamic Limits 8h/12h)...`);

        try {
            // Find all characters with any active activity
            const { data: allActive, error } = await this.supabase
                .from('characters')
                .select('id, user_id, name, current_activity, state, activity_started_at')
                .or('current_activity.not.is.null,state->combat.not.is.null,state->dungeon.not.is.null');

            if (error) throw error;

            if (!allActive || allActive.length === 0) {
                console.log("[MAINTENANCE] No active characters found.");
                return;
            }

            const toCleanup = allActive.filter(char => {
                const limitMs = this.getMaxIdleTime(char);
                let startTime = null;
                if (char.state.dungeon && char.state.dungeon.started_at) {
                    startTime = new Date(char.state.dungeon.started_at);
                } else if (char.state.combat && char.state.combat.started_at) {
                    startTime = new Date(char.state.combat.started_at);
                } else if (char.current_activity && char.activity_started_at) {
                    startTime = new Date(char.activity_started_at);
                }

                if (startTime && !isNaN(startTime.getTime())) {
                    return (nowMs - startTime.getTime()) > limitMs;
                }
                return false;
            });

            if (toCleanup.length === 0) {
                console.log("[MAINTENANCE] No characters found exceeding their respective idle limits.");
                return;
            }

            console.log(`[MAINTENANCE] Found ${toCleanup.length} characters to clean up.`);

            for (const char of toCleanup) {
                console.log(`[MAINTENANCE] Cleaning up ${char.name} (${char.id})...`);
                // Calling getCharacter with catchup=true will process gains up to 12h and clear the activity
                await this.executeLocked(char.user_id, async () => {
                    await this.getCharacter(char.user_id, char.id, true);
                });
            }

            console.log("[MAINTENANCE] Background cleanup finished.");
        } catch (err) {
            console.error("[MAINTENANCE] Error during background cleanup:", err);
        }
    }

    async processTick(userId, characterId) {
        const char = await this.getCharacter(userId, characterId);
        if (!char) return null;

        // Only sync last_saved if we aren't currently waiting for a persistence sync or a catchup just happened
        // If we set it here inconditionally, we might stomp over the catchup leftovers
        if (!this.isLocked(userId)) {
            char.last_saved = new Date().toISOString();
        }

        const foodResult = this.processFood(char);
        const foodUsed = foodResult.used;

        if (!char.current_activity && !char.state.combat && !foodUsed && !char.state.dungeon) return null;

        const now = Date.now();
        const IDLE_LIMIT_MS = this.getMaxIdleTime(char);
        const limitHours = IDLE_LIMIT_MS / (60 * 60 * 1000);
        let hasChanges = false;

        // Independent Activity Limit Check
        if (char.current_activity && char.activity_started_at) {
            if (now - new Date(char.activity_started_at).getTime() > IDLE_LIMIT_MS) {
                console.log(`[LIMIT] ${limitHours}h activity limit reached for ${char.name}. Stopping activity.`);
                char.current_activity = null;
                char.activity_started_at = null;
                hasChanges = true;
            }
        }

        // Independent Combat Limit Check
        if (char.state.combat && char.state.combat.started_at) {
            if (now - new Date(char.state.combat.started_at).getTime() > IDLE_LIMIT_MS) {
                console.log(`[LIMIT] ${limitHours}h combat limit reached for ${char.name}. Stopping combat.`);
                delete char.state.combat;
                hasChanges = true;
            }
        }

        // Independent Dungeon Limit Check
        if (char.state.dungeon && char.state.dungeon.started_at) {
            if (now - new Date(char.state.dungeon.started_at).getTime() > IDLE_LIMIT_MS) {
                console.log(`[LIMIT] ${limitHours}h dungeon limit reached for ${char.name}. Stopping dungeon.`);
                delete char.state.dungeon;
                hasChanges = true;
            }
        }

        if (hasChanges) {
            this.markDirty(char.id);
            await this.persistCharacter(char.id);

            // If everything was stopped by the limit check, return early
            if (!char.current_activity && !char.state.combat && !char.state.dungeon) {
                return {
                    success: false,
                    message: `${limitHours}-hour idle limit reached. All actions stopped.`,
                    status: await this.getStatus(char.user_id, false, char.id)
                };
            }
        }
        let leveledUp = null;
        let itemsGained = 0;
        let lastActivityResult = null;
        let combatResult = null;
        let activityFinished = false;

        if (char.current_activity) {
            const { type, item_id, actions_remaining, time_per_action = 3, next_action_at } = char.current_activity;
            let targetTime = Number(next_action_at);
            if (!targetTime) {
                targetTime = now + (time_per_action * 1000);
                char.current_activity.next_action_at = targetTime;
            }

            if (now >= targetTime) {
                const item = ITEM_LOOKUP[item_id];
                if (!item) {
                    console.error(`[ProcessTick] Item not found in LOOKUP: ${item_id}`);
                    char.current_activity = null;
                    return { success: false, message: "Item not found" };
                }

                if (actions_remaining > 0) {
                    let result = null;
                    try {
                        const normalizedType = type.toUpperCase();
                        switch (normalizedType) {
                            case 'GATHERING': result = await this.activityManager.processGathering(char, item); break;
                            case 'REFINING': result = await this.activityManager.processRefining(char, item); break;
                            case 'CRAFTING': result = await this.activityManager.processCrafting(char, item); break;
                        }
                        if (result && result.error) {
                            // console.log(`[ProcessTick] Activity Failed for ${char.name}: ${result.error}`);
                        } else if (result) {
                            // console.log(`[ProcessTick] Activity Success for ${char.name}: ${item.name} (${result.skillKey})`);
                        }
                    } catch (err) {
                        console.error(`[ProcessTick] Activity Error for ${char.name} (${type}, ${item_id}):`, err);
                        char.current_activity = null;
                        return { success: false, message: "Activity crashed: " + err.message };
                    }

                    char.current_activity.next_action_at = targetTime + (time_per_action * 1000);
                    if (now - char.current_activity.next_action_at > 5000) {
                        char.current_activity.next_action_at = now + (time_per_action * 1000);
                    }

                    if (result && !result.error) {
                        itemsGained++;
                        if (result.leveledUp) leveledUp = result.leveledUp;
                        lastActivityResult = result;

                        // Track session stats
                        const activity = char.current_activity;
                        if (activity) {
                            if (!activity.sessionItems) activity.sessionItems = {};
                            if (typeof activity.sessionXp === 'undefined') activity.sessionXp = 0;

                            if (result.itemGained) {
                                activity.sessionItems[result.itemGained] = (activity.sessionItems[result.itemGained] || 0) + (result.amountGained || 1);
                            }
                            if (result.xpGained) {
                                const stats = this.inventoryManager.calculateStats(char);
                                const xpBonus = stats.globals?.xpYield || 0;
                                const finalXp = Math.floor(result.xpGained * (1 + xpBonus / 100));
                                activity.sessionXp = (activity.sessionXp || 0) + finalXp;
                            }
                        }

                        const newActionsRemaining = actions_remaining - 1;
                        if (result.isDuplication) {
                            console.log(`[ACTIVITY-LOG] Duplication Hit! User=${char.name}, Item=${result.itemGained}, RemBefore=${actions_remaining}, RemAfter=${newActionsRemaining}`);
                        }

                        activityFinished = newActionsRemaining <= 0;
                        if (activityFinished) {
                            // Generate final report before clearing
                            const elapsedSeconds = char.activity_started_at ? (Date.now() - new Date(char.activity_started_at).getTime()) / 1000 : 0;
                            this.addActionSummaryNotification(char, activity.type, {
                                itemsGained: activity.sessionItems,
                                xpGained: { [result.skillKey]: activity.sessionXp },
                                totalTime: elapsedSeconds
                            });

                            char.current_activity = null;
                            char.activity_started_at = null;
                        } else {
                            char.current_activity.actions_remaining = newActionsRemaining;
                        }
                    } else {
                        lastActivityResult = result;
                        // For failure (e.g. no ingredients), also notify if we had progress
                        const activity = char.current_activity;
                        if (activity && (activity.sessionXp > 0 || Object.keys(activity.sessionItems).length > 0)) {
                            const elapsedSeconds = char.activity_started_at ? (Date.now() - new Date(char.activity_started_at).getTime()) / 1000 : 0;
                            this.addActionSummaryNotification(char, activity.type, {
                                itemsGained: activity.sessionItems,
                                xpGained: { [activity.type]: activity.sessionXp }, // Simplified key
                                totalTime: elapsedSeconds
                            });
                        }
                        char.current_activity = null;
                        char.activity_started_at = null;
                    }
                }
            }
        }

        if (leveledUp) {
            const skillName = leveledUp.skill.replace(/_/g, ' ');
            this.addNotification(char, 'LEVEL_UP', `Your ${skillName} skill raised to level ${leveledUp.level}!`);
        }

        let stateChanged = false;

        if (char.state.combat) {
            const combat = char.state.combat;
            let nextAttack = Number(combat.next_attack_at) || (now + 500);

            if (!combat.next_attack_at) {
                combat.next_attack_at = nextAttack;
                stateChanged = true;
            }

            // Respawn Delay Check
            if (combat.respawn_at) {
                if (now < combat.respawn_at) {
                    // Waiting for respawn...
                    return null; // Skip processing this tick
                } else {
                    // Respawn time reached!
                    combat.mobHealth = combat.mobMaxHealth;
                    delete combat.respawn_at;
                    stateChanged = true;
                }
            }

            const stats = this.inventoryManager.calculateStats(char);
            const atkSpeed = Math.max(200, Number(stats.attackSpeed) || 1000);
            let roundsThisTick = 0;
            const MAX_ROUNDS = 20; // Allow catching up faster
            const combatRounds = [];

            while (now >= combat.next_attack_at && roundsThisTick < MAX_ROUNDS && char.state.combat) {
                try {
                    const roundResult = await this.combatManager.processCombatRound(char, combat.next_attack_at);
                    roundsThisTick++;

                    if (roundResult) {
                        combatRounds.push(roundResult);
                        // We take the last one as the primary combatResult for basic compatibility
                        combatResult = roundResult;

                        // COMIDA ONLINE: Consumir comida ENTRE os rounds de uma única tick para evitar morte por burst
                        this.processFood(char);
                    }

                    // Advance the timer by exactly one interval
                    combat.next_attack_at += atkSpeed;
                    stateChanged = true;

                    // If character died or combat stopped, break the loop
                    if (!char.state.combat) break;

                    // If Mob Died (Victory), apply delay and break loop
                    if (roundResult && roundResult.details && roundResult.details.victory) {
                        combat.next_attack_at += 1000; // Add 1s delay penalty
                        combat.respawn_at = now + 1000; // Set visual/logic blocker
                        stateChanged = true;
                        break; // Stop multiple kills in one tick
                    }

                } catch (e) {
                    console.error(`[COMBAT_ERROR] Error in processCombatRound for ${char.name}:`, e);
                    // Write to file for debug
                    const fs = require('fs');
                    fs.appendFileSync('server_combat_errors.log', `[${new Date().toISOString()}] ${e.message}\n${e.stack}\n---\n`);
                    break;
                }
            }

            // If we have multiple rounds, we attach them to the result
            if (combatRounds.length > 0) {
                // Fix Circular Reference: Create a new object instead of mutating one inside the array
                const primary = combatResult || combatRounds[0];
                combatResult = {
                    ...primary,
                    allRounds: combatRounds
                };

                // Sum up totals for the primary result object to keep UI counters happy
                combatResult.details = {
                    ...primary.details,
                    totalPlayerDmgThisTick: combatRounds.reduce((acc, r) => acc + (r.details?.playerDmg || 0), 0),
                    totalMobDmgThisTick: combatRounds.reduce((acc, r) => acc + (r.details?.mobDmg || 0), 0)
                };
            }

            // Safety: If timer is still in the past after MAX_ROUNDS, jump it forward to now
            if (char.state.combat && now >= combat.next_attack_at) {
                combat.next_attack_at = now + atkSpeed;
                stateChanged = true;
            }

            // Safety: Check for stuck timer in far future (> 10s)
            if (char.state.combat && combat.next_attack_at > now + 10000) {
                combat.next_attack_at = now;
                stateChanged = true;
            }
        }

        let dungeonResult = null;
        if (char.state.dungeon) {
            try {
                dungeonResult = await this.dungeonManager.processDungeonTick(char);
                if (dungeonResult) {
                    stateChanged = true;
                    // Merge update into state so it's visible in getStatus
                    if (dungeonResult.dungeonUpdate) {
                        Object.assign(char.state.dungeon, dungeonResult.dungeonUpdate);
                    }
                    if (dungeonResult.leveledUp) {
                        leveledUp = dungeonResult.leveledUp;
                    }
                }
            } catch (e) {
                console.error("Dungeon Error:", e);
            }
        }

        if (itemsGained > 0 || combatResult || foodUsed || activityFinished || stateChanged || dungeonResult) {
            this.markDirty(char.id);
        }

        if (char.current_activity || char.state.combat || itemsGained > 0 || combatResult || dungeonResult) {
            const returnObj = {
                success: true,
                message: lastActivityResult?.message || combatResult?.message || dungeonResult?.dungeonUpdate?.message || (foodUsed ? "Food consumed" : ""),
                leveledUp,
                activityFinished,
                combatUpdate: combatResult,
                dungeonUpdate: dungeonResult?.dungeonUpdate,
                healingUpdate: foodUsed ? { amount: foodResult.amount, source: 'FOOD' } : null,
                status: {
                    character_id: char.id,
                    user_id: char.user_id,
                    name: char.name,
                    state: char.state,
                    calculatedStats: this.inventoryManager.calculateStats(char),
                    current_activity: char.current_activity,
                    activity_started_at: char.activity_started_at,
                    dungeon_state: char.state.dungeon,
                    serverTime: Date.now()
                }
            };
            if (char.state.combat) {
                // console.log(`[DEBUG-TICK] Sending Status. Kills: ${char.state.combat.kills}`);
            }
            return returnObj;
        }
        return lastActivityResult || combatResult;
    }

    addXP(char, skillKey, amount) {
        if (!skillKey || !char.state.skills[skillKey]) return null;
        const skill = char.state.skills[skillKey];

        // Safety Cap & Type check
        let safeAmount = Number(amount) || 0;
        if (safeAmount > 100_000_000) safeAmount = 100_000_000;
        if (safeAmount < 0) safeAmount = 0;

        skill.xp += safeAmount;
        let leveledUp = false;
        let nextLevelXP = calculateNextLevelXP(skill.level);
        // Loop while we have enough XP and haven't hit the cap
        while (skill.xp >= nextLevelXP && skill.level < 100) {
            skill.level++;
            skill.xp -= nextLevelXP;
            leveledUp = true;
            nextLevelXP = calculateNextLevelXP(skill.level);
        }
        return leveledUp ? { skill: skillKey, level: skill.level } : null;
    }

    async saveState(charId, state) {
        this.markDirty(charId);
        await this.persistCharacter(charId);
    }

    addNotification(char, type, message) {
        if (!char.state.notifications) char.state.notifications = [];
        char.state.notifications.unshift({
            id: Date.now() + Math.random(),
            type,
            message,
            timestamp: Date.now(),
            read: false
        });
        // Keep only last 50
        if (char.state.notifications.length > 50) {
            char.state.notifications = char.state.notifications.slice(0, 50);
        }
    }

    addActionSummaryNotification(char, actionType, stats) {
        // console.log(`[DEBUG] addActionSummaryNotification for ${char.name}. Type: ${actionType}`);
        // stats can be offlineReport or a simple gains object
        // { itemsGained: {}, xpGained: {}, totalTime: seconds, kills?: number, silverGained?: number, elapsedTime?: number }
        const { itemsGained, xpGained, totalTime, kills, silverGained, elapsedTime } = stats;

        let timeVal = totalTime || elapsedTime || 0;
        let timeStr = "";
        if (timeVal < 60) timeStr = `${Math.floor(timeVal)}s`;
        else if (timeVal < 3600) timeStr = `${Math.floor(timeVal / 60)}m ${Math.floor(timeVal % 60)}s`;
        else timeStr = `${Math.floor(timeVal / 3600)}h ${Math.floor((timeVal % 3600) / 60)}m`;

        let message = `📜 ${actionType} Summary\n`;
        message += `⏱️ ${timeStr}`;

        if (kills) message += `\n💀 ${kills} Kills`;

        for (const [skill, xp] of Object.entries(xpGained || {})) {
            if (xp > 0) message += `\n✨ +${xp} ${skill.replace(/_/g, ' ')}`;
        }

        if (silverGained) message += `\n💰 +${silverGained.toLocaleString()} Silver`;

        const itemEntries = Object.entries(itemsGained || {});
        if (itemEntries.length > 0) {
            message += `\n📦 Loot:`;
            for (const [id, qty] of itemEntries) {
                message += `\n • ${qty}x ${id.replace(/_/g, ' ')}`;
            }
        }

        // console.log(`[NOTIF] Adding system notif for ${char.name}: ${message}`);
        // this.addNotification(char, 'SYSTEM', message);
    }

    processFood(char) {
        if (!char.state.equipment || !char.state.equipment.food) return { used: false, amount: 0 };
        const food = char.state.equipment.food;
        if (!food.heal || !food.amount) return { used: false, amount: 0 };

        const stats = this.inventoryManager.calculateStats(char);
        const maxHp = stats.maxHP;
        let currentHp = char.state.health || 0;
        let eatenCount = 0;
        let totalHealed = 0;
        const MAX_EATS_PER_TICK = 50;

        // Eat while HP is missing and we haven't hit the massive limit
        // STRICT RULE: Only eat if the heal fits entirely (No Waste)
        while (food.amount > 0 && eatenCount < MAX_EATS_PER_TICK) {
            const missing = maxHp - currentHp;
            const hpPercent = (currentHp / maxHp) * 100;

            // SAFETY RULE: Eat if the heal fits entirely OR if HP is dangerously low (< 40%)
            if (missing >= food.heal || hpPercent < 40) {
                const actualHeal = Math.min(food.heal, missing);
                if (actualHeal <= 0 && hpPercent >= 40) break; // Safety break

                currentHp = currentHp + actualHeal;
                food.amount--;
                eatenCount++;
                totalHealed += actualHeal;

                // Update instantly to recalculate 'missing' for next loop iteration
                char.state.health = currentHp;
                if (char.state.combat) {
                    char.state.combat.playerHealth = currentHp;
                }
            } else {
                break;
            }
        }

        if (food.amount <= 0) {
            delete char.state.equipment.food;
        }

        return { used: eatenCount > 0, amount: totalHealed };
    }

    async getLeaderboard(type = 'COMBAT', requesterId = null, mode = 'NORMAL') {
        const isIronman = (mode === 'IRONMAN');
        const limit = 100;

        let leaderboardData = [];
        let userRankData = null;

        try {
            // Map legacy types
            if (type === 'DUNGEON') type = 'DUNGEONEERING';

            if (type === 'SILVER') {
                const { data, error } = await this.supabase
                    .from('characters_v2')
                    .select('id, name, silver, crowns, is_ironman')
                    .eq('is_ironman', isIronman)
                    .order('silver', { ascending: false })
                    .limit(limit);

                if (error) throw error;

                leaderboardData = data.map(c => ({
                    id: c.id,
                    name: c.name,
                    state: {
                        silver: c.silver,
                        crowns: c.crowns,
                        isIronman: c.is_ironman,
                        skills: {} // Empty for silver ranking
                    }
                }));

            } else if (type === 'LEVEL') {
                try {
                    const { data, error } = await this.supabase
                        .from('view_leaderboard_total_level')
                        .select('id, name, is_ironman, total_level')
                        .eq('is_ironman', isIronman)
                        .order('total_level', { ascending: false })
                        .limit(limit);

                    if (error) throw error;

                    leaderboardData = data.map(c => ({
                        id: c.id,
                        name: c.name,
                        totalLevel: c.total_level, // Pass directly to frontend
                        state: {
                            isIronman: c.is_ironman,
                            skills: {} // No details needed for total level list
                        }
                    }));
                } catch (err) {
                    console.warn("[RANKING] Could not fetch Total Level view:", err.message);
                    leaderboardData = [];
                }

            } else {
                // Specific Skill (e.g. 'COMBAT', 'WOODCUTTING')
                // Query character_skills joined with characters_v2
                // We need to filter by mode on the joined table.
                const { data, error } = await this.supabase
                    .from('character_skills')
                    .select(`
                        character_id, 
                        skill_id, 
                        level, 
                        xp, 
                        characters_v2!inner(id, name, is_ironman)
                    `)
                    .eq('skill_id', type)
                    .eq('characters_v2.is_ironman', isIronman)
                    .order('level', { ascending: false })
                    .order('xp', { ascending: false })
                    .limit(limit);

                if (error) throw error;

                leaderboardData = data.map(row => ({
                    id: row.characters_v2.id,
                    name: row.characters_v2.name,
                    state: {
                        isIronman: row.characters_v2.is_ironman,
                        skills: {
                            [type]: { level: row.level, xp: row.xp }
                        }
                    }
                }));
            }

            // User Rank Logic (if requesterId is provided)
            // This is harder with pagination/limit. We only check if user is in top 100 for now.
            // Or we do a separate query for user's specific rank? 
            // For now, check if in list.
            if (requesterId) {
                const index = leaderboardData.findIndex(c => c.id === requesterId);
                if (index !== -1) {
                    userRankData = {
                        rank: index + 1,
                        character: leaderboardData[index]
                    };
                }
            }

            return {
                type,
                mode,
                top100: leaderboardData,
                userRank: userRankData
            };

        } catch (err) {
            console.error("[RANKING] Error:", err);
            return { type, top100: [], userRank: null };
        }
    };

    // Delegation Methods
    async startActivity(u, c, t, i, q) { return this.activityManager.startActivity(u, c, t, i, q); }
    async stopActivity(u, c) { return this.activityManager.stopActivity(u, c); }

    async startCombat(u, c, m, t) { return this.combatManager.startCombat(u, c, m, t); }
    async stopCombat(u, c) { return this.combatManager.stopCombat(u, c); }

    async equipItem(u, c, i) { return this.inventoryManager.equipItem(u, c, i); }
    async unequipItem(u, c, s) { return this.inventoryManager.unequipItem(u, c, s); }

    async getMarketListings(f) { return this.marketManager.getMarketListings(f); }
    async sellItem(u, c, i, q) {
        return this.marketManager.sellItem(u, c, i, q);
    }
    async listMarketItem(u, c, i, a, p) {
        const char = await this.getCharacter(u, c);
        if (char?.state?.isIronman) throw new Error("Ironman characters cannot use the Market.");
        return this.marketManager.listMarketItem(u, c, i, a, p);
    }
    async buyMarketItem(b, c, l, q) {
        const char = await this.getCharacter(b, c);
        if (char?.state?.isIronman) throw new Error("Ironman characters cannot use the Market.");
        return this.marketManager.buyMarketItem(b, c, l, q);
    }
    async cancelMarketListing(u, c, l) {
        const char = await this.getCharacter(u, c);
        if (char?.state?.isIronman) throw new Error("Ironman characters cannot use the Market.");
        return this.marketManager.cancelMarketListing(u, c, l);
    }
    async claimMarketItem(u, c, cl) { return this.marketManager.claimMarketItem(u, c, cl); }

    async startDungeon(u, c, d, r) { return this.dungeonManager.startDungeon(u, c, d, r); }
    async stopDungeon(u, c) { return this.dungeonManager.stopDungeon(u, c); }
    async consumeItem(userId, characterId, itemId, quantity = 1) {
        const char = await this.getCharacter(userId, characterId);
        const itemData = this.inventoryManager.resolveItem(itemId);
        const safeQty = Math.max(1, parseInt(typeof quantity === 'object' ? quantity.qty : quantity) || 1);


        if (!itemData) throw new Error("Item not found");

        const invQty = char.state.inventory?.[itemId] || 0;
        if (invQty < safeQty) throw new Error(`You don't have enough ${itemData.name}`);

        let message = ""; // Neutralized message for toast suppression

        if (itemData.type === 'FOOD') {
            const stats = this.inventoryManager.calculateStats(char);
            const healAmount = (itemData.heal || 50) * safeQty;
            const currentHp = char.state.health || 0;
            const newHp = Math.min(stats.maxHP, currentHp + healAmount);

            char.state.health = newHp;
            // message += ` (Recovered ${healAmount} HP)`;
            this.inventoryManager.consumeItems(char, { [itemId]: safeQty });
        } else if (itemData.type === 'POTION') {
            const effect = itemData.effect;
            const value = itemData.value;
            const tier = itemData.tier || 1;
            const baseDuration = itemData.duration || 3600;
            const totalDuration = baseDuration * safeQty;

            // NEW: Tier Check and Confirmation Logic
            if (!char.state.active_buffs) char.state.active_buffs = {};
            const existing = char.state.active_buffs[effect];
            const isExpired = !existing || existing.expiresAt <= Date.now();

            // If trying to swap tiers and not forced, ask for confirmation
            if (!isExpired && existing.tier !== tier && !quantity.force) {
                return {
                    requiresConfirmation: true,
                    pendingItem: {
                        itemId,
                        name: itemData.name,
                        oldTier: existing.tier,
                        newTier: tier,
                        quantity: safeQty
                    }
                };
            }

            // If we reach here, either it's same tier, expired, or forced
            this.inventoryManager.consumeItems(char, { [itemId]: safeQty });
            this.applyBuff(char, effect, value, totalDuration, tier);
            // message += ` (Buff Applied: +${Math.round(value * 100)}% for ${Math.round(totalDuration / 60)}m)`;
        } else {
            // General consumption for other items
            this.inventoryManager.consumeItems(char, { [itemId]: safeQty });

            if (itemData.id === 'MEMBERSHIP' || itemData.id === 'ETERNAL_MEMBERSHIP') {
                const membershipItem = { duration: (itemData.duration || 30 * 24 * 60 * 60 * 1000) * safeQty };
                const result = this.crownsManager.applyMembership(char, membershipItem);
                if (result.success) {
                    // message = result.message;
                } else {
                    throw new Error(result.error || "Failed to activate membership");
                }
            } else if (itemData.id === 'INVENTORY_SLOT_TICKET') {
                // Permanent Inventory Expansion
                char.state.extraInventorySlots = (parseInt(char.state.extraInventorySlots) || 0) + safeQty;
                // message = `Used ${safeQty}x Inventory Expansion Tickets! Your inventory capacity permanently increased by ${safeQty} slots.`;
            } else if (itemData.id === 'NAME_CHANGE_TOKEN') {
                if (char.state.pendingNameChange) {
                    throw new Error("You already have a pending name change!");
                }
                char.state.pendingNameChange = true;
                // message = "Name Change Unlocked! You can now change your name in the Profile panel.";
            } else if (itemData.id.includes('CHEST')) {
                // Chest Logic
                const tier = itemData.tier || 1;

                // Simulate adding items to check for space (Approximation)
                const tempInv = { ...char.state.inventory };
                const simulatedMax = this.inventoryManager.getMaxSlots(char);

                const totalRewards = {
                    items: {}
                };

                // 2. Loop for Quantity
                const rarityConfig = CHEST_DROP_TABLE.RARITIES[itemData.rarity] || CHEST_DROP_TABLE.RARITIES.COMMON;
                const crestChance = rarityConfig.crestChance;

                // New Shard Drop Formula: min = (tier-1)*10 + (rarity*2)+1, max = min + 1
                const rarities = ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'];
                const rarityOffset = Math.max(0, rarities.indexOf(itemData.rarity));
                const min = (tier - 1) * 10 + (rarityOffset * 2) + 1;
                const max = min + 1;
                const shardId = `T1_RUNE_SHARD`;

                for (let i = 0; i < safeQty; i++) {
                    // Collect all potential new items first
                    const potentialDrops = [];

                    if (Math.random() < crestChance) {
                        const crestId = `T${tier}_CREST`;
                        totalRewards.items[crestId] = (totalRewards.items[crestId] || 0) + 1;
                    }

                    // Rune Shards (Guaranteed range per chest: 80% min, 20% max)
                    const shardQty = Math.random() < 0.8 ? min : max;
                    totalRewards.items[shardId] = (totalRewards.items[shardId] || 0) + shardQty;
                }

                // 3. Check Space using TOTAL rewards list
                // Calculate current used slots (excluding noInventorySpace items like Runes)
                const currentUsedSlots = Object.keys(tempInv).filter(k => {
                    const item = this.inventoryManager.resolveItem(k);
                    return item && !item.noInventorySpace;
                }).length;

                let newSlotsNeeded = 0;
                for (const [rId, qty] of Object.entries(totalRewards.items)) {
                    if (!tempInv[rId]) {
                        const item = this.inventoryManager.resolveItem(rId);
                        if (item && !item.noInventorySpace) {
                            newSlotsNeeded++;
                        }
                    }
                }

                if (currentUsedSlots + newSlotsNeeded > simulatedMax) {
                    throw new Error("Inventory Full! Cannot open all chests.");
                }

                // 4. Apply Rewards (Space Guaranteed)
                let message = ""; // Neutralized for toast simplification

                const rewards = { items: [] }; // For the UI return

                for (const [rId, qty] of Object.entries(totalRewards.items)) {
                    this.inventoryManager.addItemToInventory(char, rId, qty);
                    message += `\n${qty}x ${rId.replace(/T\d+_/, '')}`;
                    rewards.items.push({ id: rId, qty });
                }

                await this.saveState(char.id, char.state);
                await this.persistCharacter(char.id);
                return { success: true, message, itemId, rewards: rewards.items.length > 0 ? rewards : null };
            } else if (false) { // Skip old block


                await this.saveState(char.id, char.state);
                return { success: true, message, itemId, rewards };
            }

            await this.saveState(char.id, char.state);
            await this.persistCharacter(char.id);
            return { success: true, message, itemId };
        }
    }

    applyBuff(char, type, value, durationSeconds, tier = 1) {
        if (!type) {
            console.error("[DEBUG-POTION] ERROR: applyBuff called with NO TYPE!");
            return;
        }
        if (!char.state.active_buffs) char.state.active_buffs = {};

        const now = Date.now();
        const existing = char.state.active_buffs[type];
        const durationMs = durationSeconds * 1000;

        // Logic: Stacking identical buffs (same tier)
        if (existing && existing.expiresAt > now && existing.tier === tier) {
            existing.expiresAt += durationMs;
            // Value might change if we ever have quality potions, but for now we follow tier
            existing.value = value;
        } else {
            // Case: No existing, expired, or forced swap (different tier handled in consumeItem)
            char.state.active_buffs[type] = {
                value: value,
                tier: tier,
                expiresAt: now + durationMs
            };
        }
    }
    async craftRune(userId, characterId, shardId, qty = 1, category = 'GATHERING') {
        console.log(`[GameManager] craftRune called for ${characterId}, shard: ${shardId}, qty: ${qty}, category: ${category}`);
        const count = Math.max(1, parseInt(qty) || 1);
        const char = await this.getCharacter(userId, characterId);
        if (!char) return { success: false, error: "Character not found" };

        // 1. Validate Category
        const types = RUNES_BY_CATEGORY[category];
        if (!types || types.length === 0) {
            return { success: false, error: `Rune type '${category}' is currently under development!` };
        }

        // 2. Validate Shard ID (Always T1 now)
        const activeShardId = 'T1_RUNE_SHARD';

        // 3. Check Quantity and Silver (Need 5 * qty and 1000 * qty)
        const totalNeeded = 5 * count;
        const totalSilverCost = 1000 * count;
        const currentQty = char.state.inventory[activeShardId] || 0;
        const currentSilver = char.state.silver || 0;

        if (currentQty < totalNeeded) {
            return { success: false, error: `Not enough shards (Need ${totalNeeded})` };
        }
        if (currentSilver < totalSilverCost) {
            return { success: false, error: `Not enough Silver! Need ${totalSilverCost.toLocaleString()} Silver.` };
        }

        // 4. Consume Shards and Silver
        this.inventoryManager.consumeItems(char, { [activeShardId]: totalNeeded });
        char.state.silver -= totalSilverCost;

        // 5. Force Tier 1 for Forgery
        const tier = 1;

        const results = [];

        // 6. Generate Runes
        for (let i = 0; i < count; i++) {
            const randomType = types[Math.floor(Math.random() * types.length)];
            const stars = 1;
            const runeId = `T${tier}_RUNE_${randomType}_${stars}STAR`;

            this.inventoryManager.addItemToInventory(char, runeId, 1);
            results.push({ item: runeId, stars, type: randomType });
        }

        // 7. Mark Dirty & Persist Immediately
        this.markDirty(char.id);
        await this.persistCharacter(char.id);

        return {
            success: true,
            items: results,
            count: count,
            // Return last item for legacy UI compatibility if needed
            item: results[results.length - 1].item,
            stars: 1
        };
    }
    async upgradeRune(userId, characterId, runeId, qty = 1) {
        console.log(`[GameManager] upgradeRune called for ${characterId}, rune: ${runeId}, qty: ${qty}`);
        const count = Math.max(1, parseInt(qty) || 1);
        const char = await this.getCharacter(userId, characterId);
        if (!char) return { success: false, error: "Character not found" };

        // 1. Validate Rune ID
        if (!runeId || !runeId.includes('_RUNE_')) {
            return { success: false, error: "Invalid Rune ID" };
        }

        // 2. Parse ID (Format: T{tier}_RUNE_{TYPE}_{stars}STAR)
        const match = runeId.match(/^T(\d+)_RUNE_(.+)_(\d+)STAR$/);
        if (!match) return { success: false, error: "Malformed Rune ID" };

        const tier = parseInt(match[1]);
        const type = match[2];
        const stars = parseInt(match[3]);

        // 3. Check Max Level & Tier Transition
        let nextStars = stars + 1;
        let nextTier = tier;

        if (stars >= 3) {
            if (tier >= 10) {
                return { success: false, error: "Rune is at absolute Maximum Tier and Star Level!" };
            }
            // Evolve to Next Tier
            nextStars = 1;
            nextTier = tier + 1;
            console.log(`[GameManager] Evolving rune ${runeId} to Tier ${nextTier}`);
        }

        // 4. Check Quantity and Silver (Need 2 * qty and 2500 * tier * qty)
        const totalNeeded = 2 * count;
        const totalSilverCost = 2500 * tier * count;
        const currentQty = char.state.inventory[runeId] || 0;
        const currentSilver = char.state.silver || 0;

        if (currentQty < totalNeeded) {
            return { success: false, error: `Not enough runes (Need ${totalNeeded})` };
        }
        if (currentSilver < totalSilverCost) {
            return { success: false, error: `Not enough Silver! Need ${totalSilverCost.toLocaleString()} Silver (T${tier} merge).` };
        }

        // 5. Consume Runes and Silver
        this.inventoryManager.consumeItems(char, { [runeId]: totalNeeded });
        char.state.silver -= totalSilverCost;

        // 6. Generate New Runes/Next Tier
        const newRuneId = `T${nextTier}_RUNE_${type}_${nextStars}STAR`;

        // 7. Add New Runes
        this.inventoryManager.addItemToInventory(char, newRuneId, count);

        // 8. Mark Dirty & Persist Immediately
        this.markDirty(char.id);
        await this.persistCharacter(char.id);

        const results = Array.from({ length: count }).map(() => ({
            item: newRuneId,
            stars: nextStars,
            type: type
        }));

        return {
            success: true,
            items: results,
            item: newRuneId,
            count: count,
            stars: nextStars,
            type: type
        };
    }

    async autoMergeRunes(userId, characterId, filters = {}) {
        console.log(`[GameManager] autoMergeRunes called for ${characterId} with filters:`, filters);
        const char = await this.getCharacter(userId, characterId);
        if (!char) throw new Error("Character not found");

        const isMember = char.state.membership?.active && char.state.membership.expiresAt > Date.now();
        if (!isMember) {
            throw new Error("Auto Merge is a Premium feature. Active Membership required.");
        }

        const {
            categoryFilter = 'ALL',
            activityFilter = 'ALL',
            effectFilter = 'ALL',
            tierFilter = 'ALL',
            starsFilter = 'ALL',
            search = ''
        } = filters;

        // --- STEP 1: CALCULATE TOTAL COST ---
        let totalUpgrades = 0;
        let totalSilverCost = 0;
        const tempInv = { ...char.state.inventory };

        let changed = true;
        while (changed) {
            changed = false;
            for (const [itemId, qty] of Object.entries(tempInv)) {
                if (qty < 2) continue;
                if (!itemId.includes('_RUNE_') || itemId.includes('SHARD')) continue;

                const match = itemId.match(/^T(\d+)_RUNE_(.+)_(\d+)STAR$/);
                if (!match) continue;

                const tier = parseInt(match[1]);
                const stars = parseInt(match[3]);

                if (stars >= 3 && tier >= 10) continue;

                // Apply Filters (same logic as below)
                const itemData = this.inventoryManager.resolveItem(itemId);
                if (!itemData) continue;
                if (search && !itemData.name.toLowerCase().includes(search.toLowerCase()) && !itemId.toLowerCase().includes(search.toLowerCase())) continue;
                if (categoryFilter !== 'ALL') {
                    const isInCategory = RUNES_BY_CATEGORY[categoryFilter]?.some(catType => itemId.includes(`_RUNE_${catType}_`));
                    if (!isInCategory) continue;
                }
                if (activityFilter !== 'ALL' && !itemId.includes(`_RUNE_${activityFilter}_`)) continue;
                if (effectFilter !== 'ALL' && !itemId.includes(`_${effectFilter}_`)) continue;
                if (tierFilter !== 'ALL' && tier !== parseInt(tierFilter)) continue;
                if (starsFilter !== 'ALL' && stars !== parseInt(starsFilter)) continue;

                const pairs = Math.floor(qty / 2);
                if (pairs > 0) {
                    const costPerPair = 2500 * tier;
                    totalSilverCost += costPerPair * pairs;
                    totalUpgrades += pairs;

                    let nextStars = stars + 1;
                    let nextTier = tier;
                    if (stars >= 3) {
                        nextStars = 1;
                        nextTier = tier + 1;
                    }
                    const nextItemId = `T${nextTier}_RUNE_${match[2]}_${nextStars}STAR`;

                    tempInv[itemId] -= (pairs * 2);
                    if (tempInv[itemId] <= 0) delete tempInv[itemId];
                    tempInv[nextItemId] = (tempInv[nextItemId] || 0) + pairs;
                    changed = true;
                }
            }
        }

        if (totalUpgrades === 0) {
            throw new Error("No runes available to merge (need at least 2 of the same type/tier).");
        }

        const currentSilver = char.state.silver || 0;
        if (currentSilver < totalSilverCost) {
            throw new Error(`Insufficient Silver! Auto-merge total cost: ${totalSilverCost.toLocaleString()} Silver. You have ${currentSilver.toLocaleString()}.`);
        }

        // --- STEP 2: APPLY MERGES AND DEDUCT SILVER ---
        char.state.silver -= totalSilverCost;
        const createdItems = [];

        // Track what was created at each step
        let subChanged = true;
        const subInv = { ...char.state.inventory };
        while (subChanged) {
            subChanged = false;
            for (const [itemId, qty] of Object.entries(subInv)) {
                if (qty < 2) continue;
                if (!itemId.includes('_RUNE_') || itemId.includes('SHARD')) continue;

                const match = itemId.match(/^T(\d+)_RUNE_(.+)_(\d+)STAR$/);
                if (!match) continue;

                const tier = parseInt(match[1]);
                const stars = parseInt(match[3]);
                if (stars >= 3 && tier >= 10) continue;

                // Apply same filters
                const itemData = this.inventoryManager.resolveItem(itemId);
                if (!itemData) continue;
                if (search && !itemData.name.toLowerCase().includes(search.toLowerCase()) && !itemId.toLowerCase().includes(search.toLowerCase())) continue;
                if (categoryFilter !== 'ALL') {
                    const isInCategory = RUNES_BY_CATEGORY[categoryFilter]?.some(catType => itemId.includes(`_RUNE_${catType}_`));
                    if (!isInCategory) continue;
                }
                if (activityFilter !== 'ALL' && !itemId.includes(`_RUNE_${activityFilter}_`)) continue;
                if (effectFilter !== 'ALL' && !itemId.includes(`_${effectFilter}_`)) continue;
                if (tierFilter !== 'ALL' && tier !== parseInt(tierFilter)) continue;
                if (starsFilter !== 'ALL' && stars !== parseInt(starsFilter)) continue;

                const pairs = Math.floor(qty / 2);
                if (pairs > 0) {
                    let nextStars = stars + 1;
                    let nextTier = tier;
                    if (stars >= 3) {
                        nextStars = 1;
                        nextTier = tier + 1;
                    }
                    const nextItemId = `T${nextTier}_RUNE_${match[2]}_${nextStars}STAR`;

                    subInv[itemId] -= (pairs * 2);
                    if (subInv[itemId] <= 0) delete subInv[itemId];
                    subInv[nextItemId] = (subInv[nextItemId] || 0) + pairs;

                    // Track for result modal
                    for (let i = 0; i < pairs; i++) {
                        createdItems.push({ item: nextItemId, qty: 1 });
                    }
                    subChanged = true;
                }
            }
        }

        char.state.inventory = subInv;
        this.markDirty(char.id);
        await this.persistCharacter(char.id);

        return {
            success: true,
            items: createdItems,
            count: createdItems.length,
            message: `Successfully performed ${totalUpgrades} merges for ${totalSilverCost.toLocaleString()} Silver!`
        };
    }
}
