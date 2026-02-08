/**
 * CORRECTED MIGRATION SCRIPT
 * 
 * Migrates:
 * 1. Messages (Omitting ID to fix UUID error)
 * 2. Trade Sessions
 * 3. Dungeon History (Full restore)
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

async function migrateAllRemaining() {
    console.log('🚀 Starting Full Restoration...');

    // TRUNCATE target tables to ensure clean slate
    console.log('🧹 Clearing target tables...');
    try {
        await test.from('messages').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        await test.from('trade_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        await test.from('dungeon_history').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    } catch (e) {
        console.log('Error clearing tables:', e.message);
    }
    console.log('   ✅ Tables cleared');

    // 1. MESSAGES
    console.log('\n💬 Migrating Messages...');
    const { data: msgs } = await prod.from('messages').select('*');
    if (msgs && msgs.length > 0) {
        const msgRows = msgs.map(m => ({
            // id: m.id, // OMIT due to type mismatch
            channel: m.channel,
            content: m.content || m.message,
            user_id: m.user_id,
            character_id: m.character_id,
            character_name: m.character_name || 'Unknown',
            created_at: m.created_at
        }));

        for (let i = 0; i < msgRows.length; i += 50) {
            const batch = msgRows.slice(i, i + 50);
            const { error } = await test.from('messages').insert(batch);
            if (error) console.log(`   ❌ Msg Batch Error: ${error.message}`);
        }
        console.log(`   ✅ Processed ${msgs.length} messages.`);
    }

    // 2. TRADE SESSIONS
    console.log('\n🤝 Migrating Trade Sessions...');
    const { data: trades } = await prod.from('trade_sessions').select('*');
    if (trades && trades.length > 0) {
        const tradeRows = trades.map(t => ({
            // id: t.id, // Omit ID just in case
            seller_id: t.seller_id,
            buyer_id: t.buyer_id,
            items: t.items,
            price: t.price,
            status: t.status,
            created_at: t.created_at,
            completed_at: t.completed_at
        }));

        for (let i = 0; i < tradeRows.length; i += 50) {
            const batch = tradeRows.slice(i, i + 50);
            const { error } = await test.from('trade_sessions').insert(batch);
            if (error) console.log(`   ❌ Trade Batch Error: ${error.message}`);
        }
        console.log(`   ✅ Processed ${trades.length} trade sessions.`);
    }

    // 3. DUNGEON HISTORY
    console.log('\n🏰 Restoring Dungeon History...');
    let totalDungeons = 0;
    let page = 0;
    const pageSize = 1000;

    // Fetch char map once
    const { data: chars } = await test.from('characters').select('id, name');
    const charMap = new Map();
    if (chars) chars.forEach(c => charMap.set(c.id, c.name));

    while (true) {
        const { data: dHist, error } = await prod.from('dungeon_history')
            .select('*')
            .range(page * pageSize, (page + 1) * pageSize - 1);

        if (error || !dHist || dHist.length === 0) break;

        const rows = dHist.map(row => ({
            // id: row.id, // OMIT ID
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

        const { error: insertError } = await test.from('dungeon_history').insert(rows);
        if (insertError) console.log(`   ❌ Dungeon Batch Error: ${insertError.message}`);
        else totalDungeons += rows.length;

        if (dHist.length < pageSize) break;
        page++;
        console.log(`   ... processed ${totalDungeons} rows`);
    }
    console.log(`   ✅ Total Dungeon History restored: ${totalDungeons}`);
}

migrateAllRemaining().catch(console.error);
