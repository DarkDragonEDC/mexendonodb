/**
 * Fix specific migration issues:
 * - Brola: stat with decimal value
 * - EternoDev: check what happened
 * - global_stats: fix format
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// SOURCE: Production Supabase
const PROD_URL = 'https://rozwhqxbpsxlxbkfzvce.supabase.co';
const PROD_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJvendocXhicHN4bHhia2Z6dmNlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2OTcyMjQxMCwiZXhwIjoyMDg1Mjk4NDEwfQ.xLoD96rYvto8JnrhvTxJfwmTxLHANcnbQQyrIc5gJ2I';

// TARGET: Test Supabase
const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const prodDb = createClient(PROD_URL, PROD_KEY);
const testDb = createClient(TEST_URL, TEST_KEY);

async function investigateEternoDev() {
    console.log('\n🔍 Investigating <EternoDev>...');

    // Check if exists in production
    const { data: prodChar } = await prodDb
        .from('characters')
        .select('id, name, state')
        .eq('name', '<EternoDev>')
        .single();

    if (!prodChar) {
        console.log('   ❌ Not found in production!');
        return;
    }

    console.log(`   Found in production: ${prodChar.id}`);

    // Check if exists in test
    const { data: testChar } = await testDb
        .from('characters_v2')
        .select('id, name')
        .eq('name', '<EternoDev>')
        .single();

    if (testChar) {
        console.log(`   ✅ Already in test characters_v2!`);
    } else {
        console.log('   ❌ Not in test characters_v2');

        // Check the skills - maybe XP overflow was the issue?
        const state = prodChar.state || {};
        if (state.skills) {
            console.log('   📊 Skills XP values:');
            for (const [skillId, data] of Object.entries(state.skills)) {
                if (data.xp > 2147483647) { // Max INT
                    console.log(`      ⚠️ ${skillId}: XP=${data.xp} (OVERFLOW!)`);
                }
            }
        }
    }

    return prodChar;
}

async function fixBrola() {
    console.log('\n🔧 Fixing Brola...');

    const { data: brola } = await prodDb
        .from('characters')
        .select('*')
        .eq('name', 'Brola')
        .single();

    if (!brola) {
        console.log('   ❌ Brola not found in production');
        return;
    }

    const state = brola.state || {};
    console.log(`   Stats: str=${state.stats?.str}, agi=${state.stats?.agi}, int=${state.stats?.int}`);

    // Fix: Force stats to integers
    const { error } = await testDb
        .from('characters_v2')
        .upsert({
            id: brola.id,
            user_id: brola.user_id,
            name: brola.name,
            created_at: brola.created_at,
            last_saved: brola.last_saved,
            is_ironman: brola.is_ironman || false,
            crowns: state.crowns || 0,
            silver: state.silver || 0,
            stat_str: Math.floor(state.stats?.str || 0),
            stat_agi: Math.floor(state.stats?.agi || 0),
            stat_int: Math.floor(state.stats?.int || 0),
            membership_tier: state.membership?.tier || null,
            membership_expires_at: null
        });

    if (error) {
        console.log(`   ❌ Error: ${error.message}`);
    } else {
        console.log('   ✅ Brola added to characters_v2!');

        // Also migrate skills and inventory
        await migrateCharacterData(brola);
    }
}

async function migrateCharacterData(char) {
    const state = char.state || {};

    // Skills
    if (state.skills) {
        for (const [skillId, data] of Object.entries(state.skills)) {
            await testDb.from('character_skills').upsert({
                character_id: char.id,
                character_name: char.name,
                skill_id: skillId,
                level: data.level || 1,
                xp: Math.min(data.xp || 0, 2147483647) // Cap XP to max int
            }, { onConflict: 'character_id,skill_id' });
        }
        console.log(`   ✅ Migrated ${Object.keys(state.skills).length} skills`);
    }

    // Inventory
    if (state.inventory) {
        for (const [itemId, value] of Object.entries(state.inventory)) {
            let quantity = typeof value === 'number' ? value : (value?.amount || value?.quantity || 0);
            if (quantity > 0) {
                await testDb.from('character_inventory').upsert({
                    character_id: char.id,
                    character_name: char.name,
                    item_id: itemId,
                    quantity,
                    quality: value?.quality || 0,
                    stars: value?.stars || 0
                }, { onConflict: 'character_id,item_id,quality,stars' });
            }
        }
        console.log(`   ✅ Migrated ${Object.keys(state.inventory).length} inventory items`);
    }
}

async function fixEternoDev() {
    console.log('\n🔧 Fixing <EternoDev>...');

    const { data: eternoDev } = await prodDb
        .from('characters')
        .select('*')
        .eq('name', '<EternoDev>')
        .single();

    if (!eternoDev) {
        console.log('   ❌ <EternoDev> not found in production');
        return;
    }

    const state = eternoDev.state || {};

    // Insert with capped/fixed values
    const { error } = await testDb
        .from('characters_v2')
        .upsert({
            id: eternoDev.id,
            user_id: eternoDev.user_id,
            name: eternoDev.name,
            created_at: eternoDev.created_at,
            last_saved: eternoDev.last_saved,
            is_ironman: eternoDev.is_ironman || false,
            crowns: state.crowns || 0,
            silver: state.silver || 0,
            stat_str: Math.floor(state.stats?.str || 0),
            stat_agi: Math.floor(state.stats?.agi || 0),
            stat_int: Math.floor(state.stats?.int || 0),
            membership_tier: state.membership?.tier || null,
            membership_expires_at: null
        });

    if (error) {
        console.log(`   ❌ Error: ${error.message}`);
    } else {
        console.log('   ✅ <EternoDev> added to characters_v2!');
        await migrateCharacterData(eternoDev);
    }
}

async function fixGlobalStats() {
    console.log('\n🔧 Fixing global_stats...');

    const { data: stats } = await prodDb
        .from('global_stats')
        .select('*');

    console.log('   Production global_stats:', stats);

    if (!stats || stats.length === 0) {
        console.log('   ℹ️ No global_stats in production, creating default');
        await testDb.from('global_stats').upsert({
            id: 1,
            total_silver_in_circulation: 0,
            total_items_crafted: 0,
            total_mobs_killed: 0,
            total_dungeons_completed: 0,
            tax_collected: 0
        });
        console.log('   ✅ Created default global_stats');
        return;
    }

    // Try to map whatever format production uses
    const row = stats[0];
    const mapped = {
        id: 1,
        total_silver_in_circulation: row.total_silver_in_circulation || row.totalSilver || row.silver || 0,
        total_items_crafted: row.total_items_crafted || row.totalCrafted || 0,
        total_mobs_killed: row.total_mobs_killed || row.totalKills || 0,
        total_dungeons_completed: row.total_dungeons_completed || 0,
        tax_collected: row.tax_collected || row.taxCollected || row.tax || 0
    };

    const { error } = await testDb.from('global_stats').upsert(mapped);

    if (error) {
        console.log(`   ❌ Error: ${error.message}`);
    } else {
        console.log('   ✅ global_stats migrated!');
    }
}

async function main() {
    console.log('╔════════════════════════════════════════════════════════════╗');
    console.log('║     FIXING MIGRATION ISSUES                                ║');
    console.log('╚════════════════════════════════════════════════════════════╝');

    await investigateEternoDev();
    await fixEternoDev();
    await fixBrola();
    await fixGlobalStats();

    // Verify
    console.log('\n📊 VERIFICATION:');
    const { count: v2Count } = await testDb.from('characters_v2').select('*', { count: 'exact', head: true });
    const { count: skillsCount } = await testDb.from('character_skills').select('*', { count: 'exact', head: true });
    const { count: statsCount } = await testDb.from('global_stats').select('*', { count: 'exact', head: true });

    console.log(`   characters_v2: ${v2Count}`);
    console.log(`   character_skills: ${skillsCount}`);
    console.log(`   global_stats: ${statsCount}`);

    console.log('\n✅ Done!');
}

main().catch(console.error);
