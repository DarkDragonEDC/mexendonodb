import fs from 'fs';
import path from 'path';
import pg from 'pg';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';

const { Client } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load environment variables from server/.env
dotenv.config({ path: path.join(__dirname, '../.env') });

const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL; // Try both common names

if (!dbUrl) {
    console.error('Missing DATABASE_URL in .env');
    // Attempt to construct from other vars if present, but usually DATABASE_URL is standard for pooled connection
    process.exit(1);
}

const client = new Client({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false } // Required for Supabase/Neon usually
});

async function runMigration() {
    try {
        await client.connect();
        const sqlPath = path.join(__dirname, '004_fix_equipment_schema.sql');
        const sql = fs.readFileSync(sqlPath, 'utf8');

        console.log('Running migration:', sqlPath);
        await client.query(sql);
        console.log('Migration completed successfully.');
    } catch (err) {
        console.error('Migration failed:', err);
    } finally {
        await client.end();
    }
}

runMigration();
