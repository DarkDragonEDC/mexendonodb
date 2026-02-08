/**
 * CORRECTED MIGRATION SCRIPT FOR TRADES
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

async function migrateTrades() {
    console.log('🚀 Starting Trade Migration...');

    // TRUNCATE target tables to ensure clean slate
    console.log('🧹 Clearing trade_sessions...');
    await test.from('trade_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');

    // MIGRATING TRADES
    console.log('\n🤝 Migrating Trade Sessions...');
    const { data: trades } = await prod.from('trade_sessions').select('*');

    // Fetch char map to get names
    const { data: chars } = await test.from('characters').select('id, name');
    const charMap = new Map();
    if (chars) chars.forEach(c => charMap.set(c.id, c.name));

    if (trades && trades.length > 0) {
        // Map fields:
        // prod: sender_id, receiver_id, sender_offer, receiver_offer, sender_accepted, receiver_accepted
        // test: player1_id, player2_id, player1_offer, player2_offer, player1_confirmed, player2_confirmed

        const tradeRows = trades.map(t => ({
            // id: t.id, // Omit ID just in case of mismatch
            player1_id: t.sender_id,
            player1_name: charMap.get(t.sender_id) || 'Unknown',
            player2_id: t.receiver_id,
            player2_name: charMap.get(t.receiver_id) || 'Unknown',
            player1_offer: t.sender_offer || {},
            player2_offer: t.receiver_offer || {},
            player1_confirmed: t.sender_accepted || false,
            player2_confirmed: t.receiver_accepted || false,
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
}

migrateTrades().catch(console.error);
