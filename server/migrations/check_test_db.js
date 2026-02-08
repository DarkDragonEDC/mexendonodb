/**
 * Quick check of test database contents
 */
import { createClient } from '@supabase/supabase-js';

const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const db = createClient(TEST_URL, TEST_KEY);

async function checkTables() {
    console.log('Checking test database tables...\n');

    const tables = [
        'characters',
        'characters_v2',
        'character_skills',
        'character_inventory',
        'character_equipment',
        'market_listings',
        'messages',
        'global_stats'
    ];

    for (const table of tables) {
        const { count, error } = await db
            .from(table)
            .select('*', { count: 'exact', head: true });

        if (error) {
            console.log(`${table}: ❌ Error - ${error.message}`);
        } else {
            console.log(`${table}: ${count} rows`);
        }
    }
}

checkTables().catch(console.error);
