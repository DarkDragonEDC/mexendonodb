/**
 * Migration script for Combat and Dungeon History
 * 
 * Maps production history data to the new test schema.
 * Handles schema differences (column names, types).
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// Fix keys from previous usages
const PROD_URL = 'https://rozwhqxbpsxlxbkfzvce.supabase.co';
const PROD_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJvendocXhicHN4bHhia2Z6dmNlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2OTcyMjQxMCwiZXhwIjoyMDg1Mjk4NDEwfQ.xLoD96rYvto8JnrhvTxJfwmTxLHANcnbQQyrIc5gJ2I';
const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJvendocXhicHN4bHhia2Z6dmNlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2OTcyMjQxMCwiZXhwIjoyMDg1Mjk4NDEwfQ.xLoD96rYvto8JnrhvTxJfwmTxLHANcnbQQyrIc5gJ2I'; // WRONG KEY COPY PASTE

// Correct Test Key (checked from previous artifacts)
const TEST_URL_CORRECT = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY_CORRECT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const prodDb = createClient(PROD_URL, PROD_KEY);
const testDb = createClient(TEST_URL_CORRECT, TEST_KEY_CORRECT);

async function migrateHistory() {
    console.log('🚀 Starting History Migration...');

    // 1. Build Character Name Lookup
    console.log('📦 Fetching character map...');
    const { data: chars } = await prodDb.from('characters').select('id, name');
    const charMap = new Map();
    if (chars) {
        chars.forEach(c => charMap.set(c.id, c.name));
    }
    console.log(`   Mapped ${charMap.size} characters.`);

    // 2. Migrate Combat History
    console.log('\n⚔️ Migrating Combat History...');
    const { data: combatData, error: cErr } = await prodDb
        .from('combat_history')
        .select('*')
        .order('occurred_at', { ascending: false })
        .limit(2000); // Limit to recent history to avoid timeout

    if (cErr) {
        console.log(`   ❌ Error fetching combat: ${cErr.message}`);
    } else if (combatData) {
        console.log(`   Found ${combatData.length} combat records.`);

        const combatRows = combatData.map(row => ({
            character_id: row.character_id,
            character_name: charMap.get(row.character_id) || 'Unknown',
            zone_id: null, // Not present in prod data
            mob_id: row.mob_id,
            kills: row.kills || 0,
            xp_gained: row.xp_gained || 0,
            loot: row.loot_gained || [],
            duration_seconds: row.duration_seconds || 0,
            created_at: row.occurred_at
        }));

        // Batch insert
        for (let i = 0; i < combatRows.length; i += 100) {
            const batch = combatRows.slice(i, i + 100);
            const { error } = await testDb.from('combat_history').insert(batch);
            if (error) console.log(`   ❌ Batch error: ${error.message}`);
        }
        console.log(`   ✅ Combat history migrated.`);
    }

    // 3. Migrate Dungeon History
    console.log('\n🏰 Migrating Dungeon History...');
    const { data: dungeonData, error: dErr } = await prodDb
        .from('dungeon_history')
        .select('*')
        .order('occurred_at', { ascending: false })
        .limit(1000);

    if (dErr) {
        console.log(`   ❌ Error fetching dungeon: ${dErr.message}`);
    } else if (dungeonData) {
        console.log(`   Found ${dungeonData.length} dungeon records.`);

        const dungeonRows = dungeonData.map(row => ({
            character_id: row.character_id,
            character_name: charMap.get(row.character_id) || 'Unknown',
            dungeon_id: row.dungeon_id,
            tier: row.tier || 1,
            floors_completed: row.wave_reached || 0,
            success: row.outcome === 'COMPLETED',
            loot: row.loot_gained || [],
            duration_seconds: row.duration_seconds || 0,
            created_at: row.occurred_at
        }));

        // Batch insert
        for (let i = 0; i < dungeonRows.length; i += 100) {
            const batch = dungeonRows.slice(i, i + 100);
            const { error } = await testDb.from('dungeon_history').insert(batch);
            if (error) console.log(`   ❌ Batch error: ${error.message}`);
        }
        console.log(`   ✅ Dungeon history migrated.`);
    }
}

migrateHistory().catch(console.error);
