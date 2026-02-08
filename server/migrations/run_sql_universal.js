import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '../.env') });

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_KEY in .env');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function run() {
    const file = process.argv[2];
    if (!file) {
        console.error('Usage: node run_sql_universal.js <file.sql>');
        process.exit(1);
    }

    const sqlPath = path.isAbsolute(file) ? file : path.join(process.cwd(), file);
    console.log(`🚀 Loading SQL from: ${sqlPath}`);
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    // Split into statements for better error reporting
    const statements = sql
        .split(';')
        .map(s => s.trim())
        .filter(s => s.length > 0 && !s.startsWith('--'));

    console.log(`📄 Found ${statements.length} statements.`);

    for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i];
        console.log(`Executing [${i + 1}/${statements.length}]: ${stmt.substring(0, 50)}...`);
        const { error } = await supabase.rpc('exec_sql', { sql_query: stmt });
        if (error) {
            console.error('❌ Error:', error.message);
            // Don't exit, try next one as some might fail if already exists (e.g. ALTER)
        } else {
            console.log('✅ Success');
        }
    }
}

run();
