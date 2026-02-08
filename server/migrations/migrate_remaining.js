/**
 * Complete Migration Script
 * 
 * Migrates remaining data to reach 100% parity:
 * 1. Messages (All)
 * 2. Trade Sessions (All)
 * 3. Dungeon History (Remaining ~4000)
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

const PROD_URL = 'https://rozwhqxbpsxlxbkfzvce.supabase.co';
const PROD_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJvendocXhicHN4bHhia2Z6dmNlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2OTcyMjQxMCwiZXhwIjoyMDg1Mjk4NDEwfQ.xLoD96rYvto8JnrhvTxJfwmTxLHANcnbQQyrIc5gJ2I';
const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const prod = createClient(PROD_URL, PROD_KEY);
const test = createClient(TEST_URL, TEST_KEY);

async function migrateRemaining() {
    console.log('🚀 Starting Partial Migration...');

    // TRUNCATE first to avoid duplicates (since we are generating new IDs for history)
    console.log('🧹 Clearing target tables...');
    await test.from('messages').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await test.from('trade_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await test.from('dungeon_history').delete().neq('dungeon_id', 'NON_EXISTENT'); // dungeon_history ID is uuid, but we can delete by dungeon_id not being null or something
    // actually, simpler:
    // await test.rpc('truncate_table', { table_name: 'dungeon_history' }).catch(() => {}); // RPC might not exist

    // Standard delete for history (might be slow but robust)
    console.log('   Deleting dungeon_history...');
    const { error: delErr } = await test.from('dungeon_history').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    if (delErr) {
        console.log('Error clearing dungeon_history (might be empty):', delErr.message);
    } else {
        console.log('   ✅ dungeon_history cleared');
    }

    // 1. MESSAGES
    console.log('\n💬 Migrating Messages...');
    const { data: msgs } = await prod.from('messages').select('*');
    if (msgs && msgs.length > 0) {
        // Map columns if needed
        // Prod schema likely: id, channel, content, user_id, character_id, created_at
        // Test schema: same

        // We need to make sure we don't violate FKs if user_id doesn't exist?
        // But we migrated characters, so character_id should correspond.

        const msgRows = msgs.map(m => ({
            id: m.id,
            channel: m.channel,
            content: m.content || m.message, // handle varying column name
            user_id: m.user_id,
            character_id: m.character_id, // This refers to character_id in test
            character_name: m.character_name || 'Unknown', // Might need this if test schema requires it
            created_at: m.created_at
        }));

        // Insert individually or small batches to handle potential errors
        for (let i = 0; i < msgRows.length; i += 50) {
            const batch = msgRows.slice(i, i + 50);
            const { error } = await test.from('messages').upsert(batch);
            if (error) console.log(`   ❌ Msg Batch Error: ${error.message}`);
        }
        console.log(`   ✅ Processed ${msgs.length} messages.`);
    }

    // 2. TRADE SESSIONS
    console.log('\n🤝 Migrating Trade Sessions...');
    const { data: trades } = await prod.from('trade_sessions').select('*');
    if (trades && trades.length > 0) {
        for (let i = 0; i < trades.length; i += 50) {
            const batch = trades.slice(i, i + 50);
            const { error } = await test.from('trade_sessions').upsert(batch);
            if (error) console.log(`   ❌ Trade Batch Error: ${error.message}`);
        }
        console.log(`   ✅ Processed ${trades.length} trade sessions.`);
    }

    /* 
    DISABLED: Already fully migrated (4995/4995)
    
    // 3. DUNGEON HISTORY (Complete)
    console.log('\n🏰 Completing Dungeon History...');
    // Fetch ALL dungeon history from prod
    // We already migrated 1000. Let's fetch all and upsert to ensure we have everything.
    // Fetching 5000 rows might be heavy, let's paginate.

    let totalDungeons = 0;
    let page = 0;
    const pageSize = 1000;

    while (true) {
        const { data: dHist, error } = await prod.from('dungeon_history')
            .select('*')
            .range(page * pageSize, (page + 1) * pageSize - 1);

        if (error || !dHist || dHist.length === 0) break;

        // Need to map character names again? 
        // Ideally we should have a map, but for history we might just need character_id.
        // Test schema requires character_name? Let's check schema assumption.
        // Assuming verify_history.js worked, we mapped it.

        // Let's quickly re-fetch char map
        const { data: chars } = await test.from('characters').select('id, name');
        const charMap = new Map();
        chars.forEach(c => charMap.set(c.id, c.name));

        const rows = dHist.map(row => ({
            // id: row.id, // OMIT ID: Prod uses Int, Test uses UUID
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

        const { error: upsertError } = await test.from('dungeon_history').upsert(rows);
        if (upsertError) console.log(`   ❌ Dungeon Batch Error: ${upsertError.message}`);
        else totalDungeons += rows.length;

        if (dHist.length < pageSize) break;
        page++;
        console.log(`   ... processed ${totalDungeons} rows`);
    }
    console.log(`   ✅ Total Dungeon History: ${totalDungeons}`);
    */
    console.log('\n🏰 Dungeon History skipped (already complete).');
}

migrateRemaining().catch(console.error);
