import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

// SOURCE: Production Supabase (legacy monolithic schema)
const SOURCE_URL = 'https://rozwhqxbpsxlxbkfzvce.supabase.co';
const SOURCE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJvendocXhicHN4bHhia2Z6dmNlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2OTcyMjQxMCwiZXhwIjoyMDg1Mjk4NDEwfQ.xLoD96rYvto8JnrhvTxJfwmTxLHANcnbQQyrIc5gJ2I';

// TARGET: New Supabase (normalized schema)
const TARGET_URL = process.env.SUPABASE_URL;
const TARGET_KEY = process.env.SUPABASE_KEY;

const source = createClient(SOURCE_URL, SOURCE_KEY);
const target = createClient(TARGET_URL, TARGET_KEY);

const CHAR_NAME = '<EternoDev>';

async function migrate() {
    console.log('🚀 Migrating from PRODUCTION (monolithic) to NEW (normalized)...\n');

    // 1. Fetch character with full state from production
    console.log('📍 Fetching character from production...');
    const { data: sourceChar, error: charErr } = await source
        .from('characters')
        .select('*')
        .eq('name', CHAR_NAME)
        .single();

    if (charErr || !sourceChar) {
        console.error('❌ Character not found:', charErr?.message);
        return;
    }

    const state = sourceChar.state || {};
    console.log(`  ✓ Found ${sourceChar.name} with state keys:`, Object.keys(state).join(', '));

    // 2. Get target character
    const { data: targetChar } = await target
        .from('characters_v2')
        .select('id')
        .eq('name', CHAR_NAME)
        .single();

    if (!targetChar) {
        console.error('❌ Target character not found. Login first!');
        return;
    }

    const charId = targetChar.id;
    console.log(`  ✓ Target ID: ${charId}\n`);

    // 3. Update characters_v2 core fields
    console.log('📦 Updating characters_v2...');
    await target.from('characters_v2').update({
        silver: state.silver || state.wallet?.silver || 0,
        crowns: state.crowns || state.wallet?.crowns || 0,
        stat_str: state.stats?.STR || 0,
        stat_agi: state.stats?.AGI || 0,
        stat_int: state.stats?.INT || 0
    }).eq('id', charId);
    console.log('  ✓ Core data updated');

    // 4. Migrate skills
    if (state.skills) {
        console.log('📦 Migrating skills...');
        await target.from('character_skills').delete().eq('character_id', charId);
        const skills = Object.entries(state.skills).map(([id, s]) => ({
            character_id: charId,
            skill_id: id,
            level: s.level || 1,
            xp: s.xp || 0
        }));
        await target.from('character_skills').insert(skills);
        console.log(`  ✓ ${skills.length} skills migrated`);
    }

    // 5. Migrate inventory
    if (state.inventory) {
        console.log('📦 Migrating inventory...');
        await target.from('character_inventory').delete().eq('character_id', charId);
        const items = Object.entries(state.inventory).map(([id, qty]) => ({
            character_id: charId,
            item_id: id,
            quantity: typeof qty === 'number' ? qty : qty?.quantity || 0,
            quality: qty?.quality || 0,
            stars: qty?.stars || 0
        })).filter(i => i.quantity > 0);
        if (items.length > 0) {
            await target.from('character_inventory').insert(items);
        }
        console.log(`  ✓ ${items.length} inventory items migrated`);
    }

    // 6. Migrate equipment
    if (state.equipment) {
        console.log('📦 Migrating equipment...');
        await target.from('character_equipment').delete().eq('character_id', charId);
        const eq = state.equipment;
        await target.from('character_equipment').insert({
            character_id: charId,
            slot_head: eq.HEAD || eq.head,
            slot_chest: eq.CHEST || eq.chest,
            slot_legs: eq.LEGS || eq.legs,
            slot_boots: eq.BOOTS || eq.boots,
            slot_gloves: eq.GLOVES || eq.gloves,
            slot_cape: eq.CAPE || eq.cape,
            slot_mainhand: eq.MAINHAND || eq.mainhand || eq.WEAPON || eq.weapon,
            slot_offhand: eq.OFFHAND || eq.offhand,
            slot_tool_pickaxe: eq.TOOL_PICKAXE || eq.tool_pickaxe,
            slot_tool_axe: eq.TOOL_AXE || eq.tool_axe,
            slot_tool_rod: eq.TOOL_ROD || eq.tool_rod,
            slot_tool_knife: eq.TOOL_KNIFE || eq.tool_knife,
            slot_tool_sickle: eq.TOOL_SICKLE || eq.tool_sickle,
            slot_food: eq.FOOD || eq.food,
            slot_potion: eq.POTION || eq.potion
        });
        console.log('  ✓ Equipment migrated');
    }

    // 7. Migrate runes
    if (state.runes && state.runes.length > 0) {
        console.log('📦 Migrating runes...');
        await target.from('character_runes').delete().eq('character_id', charId);
        const runes = state.runes.map(r => ({
            character_id: charId,
            rune_type: r.type || r.runeType,
            tier: r.tier || 1,
            stars: r.stars || 0,
            slot: r.slot,
            is_equipped: r.equipped || false
        }));
        await target.from('character_runes').insert(runes);
        console.log(`  ✓ ${runes.length} runes migrated`);
    }

    // 8. Migrate combat state
    if (state.combat) {
        console.log('📦 Migrating combat state...');
        await target.from('character_combat').delete().eq('character_id', charId);
        const c = state.combat;
        await target.from('character_combat').insert({
            character_id: charId,
            zone_id: c.zoneId || c.zone,
            mob_id: c.mobId || c.mob,
            mob_health: c.mobHealth || 0,
            mob_max_health: c.mobMaxHealth || 0,
            kills: c.kills || 0,
            total_kills: c.totalKills || 0
        });
        console.log('  ✓ Combat state migrated');
    }

    console.log('\n✅ Full migration complete! Restart server and refresh game.');
}

migrate().catch(err => {
    console.error('❌ Error:', err);
    process.exit(1);
});
