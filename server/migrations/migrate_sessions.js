/**
 * Migration script for User Sessions
 * 
 * Maps production simple session log to test environment sessions table.
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

const PROD_URL = 'https://rozwhqxbpsxlxbkfzvce.supabase.co';
const PROD_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJvendocXhicHN4bHhia2Z6dmNlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2OTcyMjQxMCwiZXhwIjoyMDg1Mjk4NDEwfQ.xLoD96rYvto8JnrhvTxJfwmTxLHANcnbQQyrIc5gJ2I';
const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg'; // Correction needed?

// Let's use the known working keys to be safe
const TEST_URL_CORRECT = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY_CORRECT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const prodDb = createClient(PROD_URL, PROD_KEY);
const testDb = createClient(TEST_URL_CORRECT, TEST_KEY_CORRECT);

async function migrateSessions() {
    console.log('🚀 Starting User Sessions Migration...');

    const { data: sessions, error } = await prodDb.from('user_sessions').select('*');
    if (error) {
        console.log(`Error fetching: ${error.message}`);
        return;
    }

    console.log(`Found ${sessions.length} sessions.`);

    const rows = sessions.map(s => ({
        user_id: s.user_id,
        connected_at: s.last_active_at,
        disconnected_at: s.last_active_at, // Assume closed
        character_id: null,
        character_name: null,
        socket_id: null,
        ip_address: null
    }));

    const { error: insertError } = await testDb.from('user_sessions').insert(rows);
    if (insertError) {
        console.log(`Error inserting: ${insertError.message}`);
    } else {
        console.log(`✅ Migrated ${rows.length} sessions.`);
    }
}

migrateSessions().catch(console.error);
