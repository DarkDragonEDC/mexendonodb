/**
 * Complete Data Migration Script
 * 
 * Migrates ALL data from production to test environment:
 * - characters (original format)
 * - global_stats
 * - messages
 * - market_listings
 * - combat_history
 * - dungeon_history
 * 
 * Usage: node migrate_all.js
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// SOURCE: Production Supabase
const SOURCE_URL = process.env.SUPABASE_URL;
const SOURCE_KEY = process.env.SUPABASE_KEY;

// TARGET: Test Supabase
const TARGET_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TARGET_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const sourceDb = createClient(SOURCE_URL, SOURCE_KEY);
const targetDb = createClient(TARGET_URL, TARGET_KEY);

async function migrateTable(tableName, options = {}) {
    console.log(`\n📦 Migrating: ${tableName}`);

    try {
        // Fetch from source
        let query = sourceDb.from(tableName).select('*');
        if (options.limit) query = query.limit(options.limit);

        const { data, error } = await query;

        if (error) {
            console.log(`   ⚠️ Could not fetch from source: ${error.message}`);
            return { success: 0, errors: 1 };
        }

        if (!data || data.length === 0) {
            console.log(`   ℹ️ No data in source table`);
            return { success: 0, errors: 0 };
        }

        console.log(`   Found ${data.length} rows`);

        // Insert into target in batches
        const batchSize = 100;
        let successCount = 0;
        let errorCount = 0;

        for (let i = 0; i < data.length; i += batchSize) {
            const batch = data.slice(i, i + batchSize);

            const { error: insertError } = await targetDb
                .from(tableName)
                .upsert(batch, { onConflict: options.conflictKey || 'id' });

            if (insertError) {
                console.log(`   ❌ Batch ${i}-${i + batch.length}: ${insertError.message}`);
                errorCount += batch.length;
            } else {
                successCount += batch.length;
            }
        }

        console.log(`   ✅ Migrated: ${successCount}/${data.length}`);
        return { success: successCount, errors: errorCount };

    } catch (err) {
        console.log(`   ❌ Error: ${err.message}`);
        return { success: 0, errors: 1 };
    }
}

async function main() {
    console.log('╔════════════════════════════════════════════════════════════╗');
    console.log('║     COMPLETE DATA MIGRATION TO TEST ENVIRONMENT            ║');
    console.log('╚════════════════════════════════════════════════════════════╝');

    const results = {};

    // Migrate all tables
    results.characters = await migrateTable('characters');
    results.global_stats = await migrateTable('global_stats');
    results.messages = await migrateTable('messages', { limit: 1000 }); // Limit chat history
    results.market_listings = await migrateTable('market_listings');
    results.combat_history = await migrateTable('combat_history', { limit: 1000 });
    results.dungeon_history = await migrateTable('dungeon_history', { limit: 1000 });

    // Print summary
    console.log('\n' + '═'.repeat(60));
    console.log('📊 MIGRATION SUMMARY');
    console.log('═'.repeat(60));

    let totalSuccess = 0;
    let totalErrors = 0;

    for (const [table, result] of Object.entries(results)) {
        console.log(`   ${table}: ${result.success} rows (${result.errors} errors)`);
        totalSuccess += result.success;
        totalErrors += result.errors;
    }

    console.log('─'.repeat(60));
    console.log(`   TOTAL: ${totalSuccess} rows migrated, ${totalErrors} errors`);
    console.log('\n✅ Migration complete!');
}

main().catch(console.error);
