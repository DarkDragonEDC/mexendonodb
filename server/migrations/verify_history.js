/**
 * Verify history tables
 */
import { createClient } from '@supabase/supabase-js';

const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const db = createClient(TEST_URL, TEST_KEY);

async function checkVals() {
    console.log('Checking history tables...\n');

    // Combat
    const { count: cCount, error: cErr } = await db.from('combat_history').select('*', { count: 'exact', head: true });
    if (cErr) console.log('Combat Error:', cErr.message);
    else console.log('Combat History Count:', cCount);

    // Dungeon
    const { count: dCount, error: dErr } = await db.from('dungeon_history').select('*', { count: 'exact', head: true });
    if (dErr) console.log('Dungeon Error:', dErr.message);
    else console.log('Dungeon History Count:', dCount);

    // EternoDev Sample
    const { data: cData } = await db.from('combat_history').select('character_name, mob_id, kills').eq('character_name', '<EternoDev>').limit(1);
    console.log('EternoDev Combat:', cData);

    const { data: dData } = await db.from('dungeon_history').select('character_name, dungeon_id, success').eq('character_name', '<EternoDev>').limit(1);
    console.log('EternoDev Dungeon:', dData);
}

checkVals().catch(console.error);
