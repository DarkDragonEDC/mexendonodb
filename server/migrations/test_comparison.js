/**
 * Compare Data Sizes: Monolithic vs Normalized
 * 
 * This script compares the data transfer sizes between:
 * - OLD: Single JSON blob (monolithic)
 * - NEW: Normalized tables (on-demand loading)
 * 
 * Usage: node test_comparison.js
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config();

// Production (old structure)
const PROD_URL = process.env.SUPABASE_URL;
const PROD_KEY = process.env.SUPABASE_KEY;

// Test (new structure)
const TEST_URL = 'https://glehctjyrunwxyjaglus.supabase.co';
const TEST_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdsZWhjdGp5cnVud3h5amFnbHVzIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3MDUxNzU2MywiZXhwIjoyMDg2MDkzNTYzfQ.pLwXmLozKhfOvz1C3TplNh82QVxVSj_GjxfmUkIaUPg';

const prodDb = createClient(PROD_URL, PROD_KEY);
const testDb = createClient(TEST_URL, TEST_KEY);

// Calculate JSON size in bytes
function getSize(obj) {
    return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

// Format bytes to human readable
function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

async function testOldStructure(characterId) {
    console.log('\n📦 TESTING OLD STRUCTURE (Monolithic)');
    console.log('─'.repeat(50));

    const { data, error } = await prodDb
        .from('characters')
        .select('*')
        .eq('id', characterId)
        .single();

    if (error) {
        console.log(`   ❌ Error: ${error.message}`);
        return null;
    }

    const totalSize = getSize(data);
    const stateSize = getSize(data.state || {});
    const inventorySize = getSize(data.state?.inventory || {});
    const skillsSize = getSize(data.state?.skills || {});

    console.log(`   Character: ${data.name}`);
    console.log(`   Total Size: ${formatBytes(totalSize)}`);
    console.log(`   ├── state: ${formatBytes(stateSize)}`);
    console.log(`   │   ├── inventory: ${formatBytes(inventorySize)}`);
    console.log(`   │   ├── skills: ${formatBytes(skillsSize)}`);
    console.log(`   │   └── other: ${formatBytes(stateSize - inventorySize - skillsSize)}`);

    return { totalSize, stateSize, inventorySize, skillsSize, name: data.name };
}

async function testNewStructure(characterId) {
    console.log('\n🆕 TESTING NEW STRUCTURE (Normalized)');
    console.log('─'.repeat(50));

    // Test 1: Basic character info only (login scenario)
    const { data: basicData } = await testDb
        .from('characters_v2')
        .select('id, name, silver, crowns, stat_str, stat_agi, stat_int')
        .eq('id', characterId)
        .single();

    const basicSize = getSize(basicData || {});
    console.log(`   1️⃣ Basic Info (login): ${formatBytes(basicSize)}`);

    // Test 2: Equipment only (equip screen)
    const { data: equipment } = await testDb
        .from('character_equipment')
        .select('*')
        .eq('character_id', characterId)
        .single();

    const equipmentSize = getSize(equipment || {});
    console.log(`   2️⃣ Equipment: ${formatBytes(equipmentSize)}`);

    // Test 3: Skills only (skills screen)
    const { data: skills } = await testDb
        .from('character_skills')
        .select('skill_id, level, xp')
        .eq('character_id', characterId);

    const skillsSize = getSize(skills || []);
    console.log(`   3️⃣ Skills: ${formatBytes(skillsSize)}`);

    // Test 4: Inventory only (inventory screen)
    const { data: inventory } = await testDb
        .from('character_inventory')
        .select('item_id, quantity, quality, stars')
        .eq('character_id', characterId);

    const inventorySize = getSize(inventory || []);
    console.log(`   4️⃣ Inventory: ${formatBytes(inventorySize)}`);

    // Test 5: Combat state only
    const { data: combat } = await testDb
        .from('character_combat')
        .select('*')
        .eq('character_id', characterId)
        .single();

    const combatSize = getSize(combat || {});
    console.log(`   5️⃣ Combat: ${formatBytes(combatSize)}`);

    // Test 6: Activity state only
    const { data: activity } = await testDb
        .from('character_activity')
        .select('*')
        .eq('character_id', characterId)
        .single();

    const activitySize = getSize(activity || {});
    console.log(`   6️⃣ Activity: ${formatBytes(activitySize)}`);

    const totalSize = basicSize + equipmentSize + skillsSize + inventorySize + combatSize + activitySize;
    console.log(`   ─────────────────────────────────`);
    console.log(`   📊 Total (all data): ${formatBytes(totalSize)}`);

    return { basicSize, equipmentSize, skillsSize, inventorySize, combatSize, activitySize, totalSize };
}

async function compareScenarios(oldData, newData) {
    console.log('\n📊 COMPARISON RESULTS');
    console.log('═'.repeat(60));

    console.log('\n🎮 SCENARIO: Player Login');
    console.log('   Old: Fetch entire character = ' + formatBytes(oldData.totalSize));
    console.log('   New: Fetch basic info only = ' + formatBytes(newData.basicSize));
    console.log(`   💰 Savings: ${((1 - newData.basicSize / oldData.totalSize) * 100).toFixed(1)}%`);

    console.log('\n⚔️ SCENARIO: Start Combat (needs stats + combat state)');
    const combatOld = oldData.totalSize;
    const combatNew = newData.basicSize + newData.combatSize;
    console.log('   Old: ' + formatBytes(combatOld));
    console.log('   New: ' + formatBytes(combatNew));
    console.log(`   💰 Savings: ${((1 - combatNew / combatOld) * 100).toFixed(1)}%`);

    console.log('\n📦 SCENARIO: Open Inventory');
    const invOld = oldData.totalSize;
    const invNew = newData.inventorySize;
    console.log('   Old: Fetch all (including inv) = ' + formatBytes(invOld));
    console.log('   New: Fetch inventory only = ' + formatBytes(invNew));
    console.log(`   💰 Savings: ${((1 - invNew / invOld) * 100).toFixed(1)}%`);

    console.log('\n📈 SCENARIO: View Skills');
    const skillsOld = oldData.totalSize;
    const skillsNew = newData.skillsSize;
    console.log('   Old: ' + formatBytes(skillsOld));
    console.log('   New: ' + formatBytes(skillsNew));
    console.log(`   💰 Savings: ${((1 - skillsNew / skillsOld) * 100).toFixed(1)}%`);

    console.log('\n🌐 SCENARIO: Full Sync (worst case - all data)');
    console.log('   Old: ' + formatBytes(oldData.totalSize));
    console.log('   New: ' + formatBytes(newData.totalSize));
    const fullDiff = oldData.totalSize - newData.totalSize;
    console.log(`   💰 Savings: ${((1 - newData.totalSize / oldData.totalSize) * 100).toFixed(1)}% (${formatBytes(Math.abs(fullDiff))} ${fullDiff > 0 ? 'smaller' : 'larger'})`);
}

async function testMultipleCharacters() {
    console.log('═'.repeat(60));
    console.log('📊 AGGREGATE STATISTICS (All Characters)');
    console.log('═'.repeat(60));

    // Get all characters from production
    const { data: allChars } = await prodDb
        .from('characters')
        .select('id, name, state');

    let totalOldSize = 0;
    let totalInventorySize = 0;
    let maxOldSize = 0;
    let maxChar = '';

    for (const char of allChars || []) {
        const size = getSize(char);
        const invSize = getSize(char.state?.inventory || {});
        totalOldSize += size;
        totalInventorySize += invSize;

        if (size > maxOldSize) {
            maxOldSize = size;
            maxChar = char.name;
        }
    }

    const avgSize = totalOldSize / (allChars?.length || 1);
    const avgInvSize = totalInventorySize / (allChars?.length || 1);

    console.log(`\n   Total Characters: ${allChars?.length || 0}`);
    console.log(`   Total Data Size: ${formatBytes(totalOldSize)}`);
    console.log(`   Average Character Size: ${formatBytes(avgSize)}`);
    console.log(`   Average Inventory Size: ${formatBytes(avgInvSize)} (${(avgInvSize / avgSize * 100).toFixed(1)}% of total)`);
    console.log(`   Largest Character: ${maxChar} (${formatBytes(maxOldSize)})`);
}

async function main() {
    console.log('╔════════════════════════════════════════════════════════════╗');
    console.log('║     ETERNALIDLE DATABASE STRUCTURE COMPARISON              ║');
    console.log('║     Monolithic JSON vs Normalized Tables                   ║');
    console.log('╚════════════════════════════════════════════════════════════╝');

    // Test with EternoDev (known large character)
    const testCharId = '95323ca3-85c9-4b5e-b4af-08aafa64c6ff'; // EternoDev

    const oldData = await testOldStructure(testCharId);
    const newData = await testNewStructure(testCharId);

    if (oldData && newData) {
        await compareScenarios(oldData, newData);
    }

    await testMultipleCharacters();

    console.log('\n✅ Comparison complete!');
}

main().catch(console.error);
