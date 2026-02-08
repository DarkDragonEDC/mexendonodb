/**
 * Data Migration Script: Monolithic to Normalized
 * 
 * This script reads characters from the OLD structure (single JSON blob)
 * and migrates them to the NEW normalized structure (multiple tables).
 * 
 * Usage: node migrate_data.js
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// SOURCE: Production Supabase (read-only)
const SOURCE_URL = process.env.SUPABASE_URL;
const SOURCE_KEY = process.env.SUPABASE_KEY;

// TARGET: Test Supabase (write)
const TARGET_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TARGET_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const sourceDb = createClient(SOURCE_URL, SOURCE_KEY);
const targetDb = createClient(TARGET_URL, TARGET_KEY);

// Track migration stats
const stats = {
    characters: 0,
    skills: 0,
    inventory: 0,
    equipment: 0,
    combat: 0,
    activity: 0,
    runes: 0,
    errors: []
};

// Helper: Convert Unix timestamp (ms) to ISO string
function toISOTimestamp(value) {
    if (!value) return null;
    // If it's already a valid ISO string, return as-is
    if (typeof value === 'string' && value.includes('T')) {
        return value;
    }
    // If it's a number (Unix timestamp in ms), convert
    if (typeof value === 'number' && value > 1000000000000) {
        try {
            return new Date(value).toISOString();
        } catch {
            return null; // Invalid timestamp
        }
    }
    return null;
}

// Helper: Extract item ID from equipment slot (handles objects)
function extractEquipmentId(slotValue) {
    if (!slotValue) return null;
    // If it's a simple string, return as-is
    if (typeof slotValue === 'string') {
        return slotValue.substring(0, 64); // Truncate if too long
    }
    // If it's an object, try to extract the item ID
    if (typeof slotValue === 'object') {
        return (slotValue.id || slotValue.item_id || slotValue.itemId || JSON.stringify(slotValue).substring(0, 64));
    }
    return null;
}

async function migrateCharacter(oldChar) {
    console.log(`\n📦 Migrating: ${oldChar.name} (${oldChar.id})`);

    const state = oldChar.state || {};

    try {
        // 1. Insert into characters_v2 (main table)
        const { error: charError } = await targetDb
            .from('characters_v2')
            .upsert({
                id: oldChar.id,
                user_id: oldChar.user_id,
                name: oldChar.name,
                created_at: oldChar.created_at,
                last_saved: oldChar.last_saved,
                is_ironman: oldChar.is_ironman || false,
                crowns: state.crowns || 0,
                silver: state.silver || 0,
                stat_str: state.stats?.str || 0,
                stat_agi: state.stats?.agi || 0,
                stat_int: state.stats?.int || 0,
                membership_tier: state.membership?.tier || null,
                membership_expires_at: toISOTimestamp(state.membership?.expiresAt)
            });

        if (charError) throw new Error(`characters_v2: ${charError.message}`);
        stats.characters++;

        // 2. Migrate skills
        if (state.skills) {
            const skillRows = Object.entries(state.skills).map(([skillId, data]) => ({
                character_id: oldChar.id,
                character_name: oldChar.name,
                skill_id: skillId,
                level: data.level || 1,
                xp: data.xp || 0
            }));

            if (skillRows.length > 0) {
                const { error: skillError } = await targetDb
                    .from('character_skills')
                    .upsert(skillRows, { onConflict: 'character_id,skill_id' });

                if (skillError) throw new Error(`character_skills: ${skillError.message}`);
                stats.skills += skillRows.length;
            }
        }

        // 3. Migrate inventory
        if (state.inventory) {
            const invRows = [];

            for (const [itemId, value] of Object.entries(state.inventory)) {
                // Handle both formats: number or {amount, quality, stars}
                let quantity, quality, stars;

                if (typeof value === 'number') {
                    quantity = value;
                    quality = 0;
                    stars = 0;
                } else if (typeof value === 'object' && value !== null) {
                    quantity = value.amount || value.quantity || 0;
                    quality = value.quality || 0;
                    stars = value.stars || 0;
                } else {
                    continue; // Skip invalid entries
                }

                if (quantity > 0) {
                    invRows.push({
                        character_id: oldChar.id,
                        character_name: oldChar.name,
                        item_id: itemId,
                        quantity,
                        quality,
                        stars
                    });
                }
            }

            if (invRows.length > 0) {
                // Batch insert in chunks of 100
                for (let i = 0; i < invRows.length; i += 100) {
                    const chunk = invRows.slice(i, i + 100);
                    const { error: invError } = await targetDb
                        .from('character_inventory')
                        .upsert(chunk, { onConflict: 'character_id,item_id,quality,stars' });

                    if (invError) throw new Error(`character_inventory: ${invError.message}`);
                }
                stats.inventory += invRows.length;
            }
        }

        // 4. Migrate equipment
        if (state.equipment) {
            const eq = state.equipment;
            const { error: eqError } = await targetDb
                .from('character_equipment')
                .upsert({
                    character_id: oldChar.id,
                    character_name: oldChar.name,
                    slot_head: extractEquipmentId(eq.head),
                    slot_chest: extractEquipmentId(eq.chest),
                    slot_legs: extractEquipmentId(eq.legs),
                    slot_boots: extractEquipmentId(eq.boots),
                    slot_gloves: extractEquipmentId(eq.gloves),
                    slot_cape: extractEquipmentId(eq.cape),
                    slot_weapon: extractEquipmentId(eq.weapon),
                    slot_offhand: extractEquipmentId(eq.offhand),
                    slot_ring: extractEquipmentId(eq.ring),
                    slot_amulet: extractEquipmentId(eq.amulet),
                    slot_tool_pickaxe: extractEquipmentId(eq.tool_pickaxe),
                    slot_tool_axe: extractEquipmentId(eq.tool_axe),
                    slot_tool_rod: extractEquipmentId(eq.tool_rod),
                    slot_tool_knife: extractEquipmentId(eq.tool_knife),
                    slot_tool_sickle: extractEquipmentId(eq.tool_sickle),
                    slot_food: extractEquipmentId(eq.food),
                    slot_potion: extractEquipmentId(eq.potion)
                });

            if (eqError) throw new Error(`character_equipment: ${eqError.message}`);
            stats.equipment++;
        }

        // 5. Migrate combat state
        if (state.combat) {
            const cb = state.combat;
            const { error: cbError } = await targetDb
                .from('character_combat')
                .upsert({
                    character_id: oldChar.id,
                    character_name: oldChar.name,
                    zone_id: cb.zone || cb.zoneId || null,
                    mob_id: cb.mob || cb.mobId || null,
                    mob_health: cb.mobHealth || 0,
                    mob_max_health: cb.mobMaxHealth || 0,
                    kills: cb.kills || 0,
                    total_kills: state.totalKills || 0
                });

            if (cbError) throw new Error(`character_combat: ${cbError.message}`);
            stats.combat++;
        }

        // 6. Migrate activity state
        if (oldChar.current_activity) {
            const act = oldChar.current_activity;
            const { error: actError } = await targetDb
                .from('character_activity')
                .upsert({
                    character_id: oldChar.id,
                    character_name: oldChar.name,
                    activity_type: act.type || null,
                    item_id: act.item_id || null,
                    actions_remaining: act.actions_remaining || 0,
                    started_at: oldChar.activity_started_at || null,
                    time_per_action: act.time_per_action || 3.0
                });

            if (actError) throw new Error(`character_activity: ${actError.message}`);
            stats.activity++;
        }

        // 7. Migrate runes
        if (state.runes && Array.isArray(state.runes)) {
            const runeRows = state.runes.map(rune => ({
                character_id: oldChar.id,
                character_name: oldChar.name,
                rune_type: rune.type || rune.runeType || 'UNKNOWN',
                tier: rune.tier || 1,
                stars: rune.stars || 0,
                slot: rune.slot || null,
                is_equipped: rune.equipped || false
            }));

            if (runeRows.length > 0) {
                const { error: runeError } = await targetDb
                    .from('character_runes')
                    .insert(runeRows);

                if (runeError) throw new Error(`character_runes: ${runeError.message}`);
                stats.runes += runeRows.length;
            }
        }

        console.log(`   ✅ Success!`);

    } catch (err) {
        console.log(`   ❌ Error: ${err.message}`);
        stats.errors.push({ name: oldChar.name, error: err.message });
    }
}

async function main() {
    console.log('='.repeat(60));
    console.log('🚀 ETERNALIDLE DATA MIGRATION');
    console.log('   From: Monolithic JSON → Normalized Tables');
    console.log('='.repeat(60));

    // Fetch all characters from source
    console.log('\n📥 Fetching characters from source database...');

    const { data: characters, error } = await sourceDb
        .from('characters')
        .select('*');

    if (error) {
        console.error('❌ Failed to fetch characters:', error.message);
        process.exit(1);
    }

    console.log(`   Found ${characters.length} characters to migrate`);

    // Migrate each character
    for (const char of characters) {
        await migrateCharacter(char);
    }

    // Print summary
    console.log('\n' + '='.repeat(60));
    console.log('📊 MIGRATION SUMMARY');
    console.log('='.repeat(60));
    console.log(`   Characters:  ${stats.characters}`);
    console.log(`   Skills:      ${stats.skills}`);
    console.log(`   Inventory:   ${stats.inventory} item stacks`);
    console.log(`   Equipment:   ${stats.equipment}`);
    console.log(`   Combat:      ${stats.combat}`);
    console.log(`   Activities:  ${stats.activity}`);
    console.log(`   Runes:       ${stats.runes}`);
    console.log(`   Errors:      ${stats.errors.length}`);

    if (stats.errors.length > 0) {
        console.log('\n❌ Errors:');
        stats.errors.forEach(e => console.log(`   - ${e.name}: ${e.error}`));
    }

    console.log('\n✅ Migration complete!');
}

main().catch(console.error);
