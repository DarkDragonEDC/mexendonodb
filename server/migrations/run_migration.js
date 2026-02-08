/**
 * Script to run SQL migrations against a Supabase project
 * Usage: node run_migration.js
 */

import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Test Supabase project credentials
const SUPABASE_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const SUPABASE_SERVICE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

async function runMigration() {
    console.log('🚀 Starting migration to test Supabase project...\n');

    // Read the SQL file
    const sqlPath = path.join(__dirname, '001_normalized_schema.sql');
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    // Split by semicolons and filter empty statements
    const statements = sql
        .split(';')
        .map(s => s.trim())
        .filter(s => s.length > 0 && !s.startsWith('--'));

    console.log(`📄 Found ${statements.length} SQL statements to execute\n`);

    let successCount = 0;
    let errorCount = 0;

    for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i];
        const preview = stmt.substring(0, 60).replace(/\n/g, ' ') + '...';

        try {
            // Use rpc to execute raw SQL
            const { error } = await supabase.rpc('exec_sql', { sql_query: stmt });

            if (error) {
                // Try direct query instead (some Supabase projects support this)
                const { error: directError } = await supabase.from('_exec').select(stmt);
                if (directError) {
                    console.log(`❌ [${i + 1}/${statements.length}] ${preview}`);
                    console.log(`   Error: ${error.message}\n`);
                    errorCount++;
                } else {
                    console.log(`✅ [${i + 1}/${statements.length}] ${preview}`);
                    successCount++;
                }
            } else {
                console.log(`✅ [${i + 1}/${statements.length}] ${preview}`);
                successCount++;
            }
        } catch (err) {
            console.log(`❌ [${i + 1}/${statements.length}] ${preview}`);
            console.log(`   Error: ${err.message}\n`);
            errorCount++;
        }
    }

    console.log('\n📊 Migration Summary:');
    console.log(`   ✅ Success: ${successCount}`);
    console.log(`   ❌ Errors: ${errorCount}`);
    console.log('\n💡 Note: If there were errors, you may need to run the SQL directly in Supabase Studio.');
    console.log(`   Open: ${SUPABASE_URL.replace('.supabase.co', '')}/project/glehctjyrunwxyjaglus/sql`);
}

runMigration().catch(console.error);
