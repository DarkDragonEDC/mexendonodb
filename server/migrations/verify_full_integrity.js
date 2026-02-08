/**
 * Comprehensive Database Verification Script
 * 
 * Compares row counts between Production and Test for ALL tables.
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

const TABLES = [
    // Core
    'characters',
    'characters_v2',

    // Normalized
    'character_skills',
    'character_inventory',
    'character_equipment',
    'character_runes',
    'character_activity',
    'character_combat',
    'character_dungeon',
    'character_stats',

    // Auxiliary
    'user_sessions',
    'messages',
    'market_listings',
    'trade_sessions',
    'combat_history',
    'dungeon_history',
    'global_stats'
];

async function verifyAll() {
    console.log('╔══════════════════════════════════════════════════════════════════════════════╗');
    console.log('║                   COMPREHENSIVE DATABASE VERIFICATION                        ║');
    console.log('╚══════════════════════════════════════════════════════════════════════════════╝');
    console.log('| Table Name            | Prod Count | Test Count | Status |');
    console.log('|-----------------------|------------|------------|--------|');

    for (const table of TABLES) {
        let prodCount = 'N/A';
        let testCount = 'ERR';
        let status = '❓';

        // Check Prod
        try {
            // Some new tables don't exist in prod, handle gracefully
            if (table === 'characters_v2' ||
                table.startsWith('character_') && table !== 'characters') {
                // These are normalized tables, they don't exist in prod as tables
                // We compare against source data in 'characters'
                prodCount = '(Derived)';
            } else {
                const { count, error } = await prod.from(table).select('*', { count: 'exact', head: true });
                if (error) {
                    if (error.code === '42P01') prodCount = 'N/A'; // Undefined table
                    else prodCount = `Err: ${error.message}`;
                } else {
                    prodCount = count;
                }
            }
        } catch (e) { prodCount = 'Err'; }

        // Check Test
        try {
            const { count, error } = await test.from(table).select('*', { count: 'exact', head: true });
            if (error) testCount = `Err: ${error.message}`;
            else testCount = count;
        } catch (e) { testCount = 'Err'; }

        // Determine Status
        if (typeof prodCount === 'number' && typeof testCount === 'number') {
            const diff = Math.abs(prodCount - testCount);
            if (prodCount === testCount) status = '✅ MATCH';
            else if (diff < 5) status = '⚠️ CLOSE'; // Allow small diffs due to live data
            else status = '❌ MISMATCH';
        } else if (prodCount === '(Derived)' && typeof testCount === 'number') {
            status = testCount > 0 ? '✅ OK' : '⚠️ EMPTY';
        } else if (prodCount === 'N/A' && typeof testCount === 'number') {
            status = '✅ NEW';
        }

        console.log(`| ${table.padEnd(21)} | ${String(prodCount).padEnd(10)} | ${String(testCount).padEnd(10)} | ${status} |`);
    }

    console.log('\n--------------------------------------------------------------------------------');
}

verifyAll().catch(console.error);
