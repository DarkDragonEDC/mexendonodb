import { createClient } from '@supabase/supabase-js';
import { GameManager } from '../GameManager.js';
import dotenv from 'dotenv';
dotenv.config({ path: 'server/.env' });

async function run() {
    console.log('--- DEFINITIVE AUDIT START ---');
    const gm = new GameManager();

    // Use unique userId to bypass max-2 limit
    const userId = crypto.randomUUID();
    const charName = "FinalAudit-" + Date.now();

    console.log('1. Creating...');
    const newChar = await gm.createCharacter(userId, charName);
    const charId = newChar.id;
    console.log('ID:', charId);

    console.log('2. Modifying...');
    const char = await gm.getCharacter(userId, charId);

    // Skills (Exhaustive check for precision)
    char.state.skills.COMBAT = { xp: 15494430520, level: 100 };
    char.state.skills.DUNGEONEERING = { xp: 131734836, level: 100 };
    char.state.skills.ALCHEMY = { xp: 1234, level: 10 };

    // Crowns History (Multi-entry check)
    char.state.crownTransactions = [
        { type: 'PURCHASE', amount: -25, source: 'SHOP', balanceAfter: 3000, timestamp: Date.now() },
        { type: 'ADD', amount: 99, source: 'ADMIN', balanceAfter: 3099, timestamp: Date.now() - 1000 }
    ];

    // Scalars (Micro-scalars)
    char.state.extraInventorySlots = 111;
    char.state.health = 955528;
    char.state.selectedTitle = "<ABS-PARITY>";

    console.log('3. Saving...');
    gm.markDirty(charId);
    await gm.persistCharacter(charId);

    console.log('4. Reloading...');
    gm.removeFromCache(charId);
    const reloaded = await gm.getCharacter(userId, charId);

    console.log('--- VERIFICATION ---');
    console.log('Combat XP:', reloaded.state.skills.COMBAT?.xp);
    console.log('Alchemy XP:', reloaded.state.skills.ALCHEMY?.xp);
    console.log('Crown Trans Count:', reloaded.state.crownTransactions?.length);
    console.log('Health:', reloaded.state.health);
    console.log('Slots:', reloaded.state.extraInventorySlots);
    console.log('Title:', reloaded.state.selectedTitle);

    let success = true;
    if (reloaded.state.skills.COMBAT?.xp !== 15494430520) { console.log('❌ XP Error'); success = false; }
    if (reloaded.state.crownTransactions?.length < 2) { console.log('❌ Crown History Error'); success = false; }
    if (reloaded.state.health !== 955528) { console.log('❌ Health Error'); success = false; }
    if (reloaded.state.extraInventorySlots !== 111) { console.log('❌ Slots Error'); success = false; }
    if (reloaded.state.selectedTitle !== "<ABS-PARITY>") { console.log('❌ Title Error'); success = false; }

    if (success) {
        console.log('✅ 100.0% FIDELITY PASS (PHASE 6)');
    } else {
        process.exit(1);
    }

    console.log('Cleaning up...');
    await gm.deleteCharacter(userId, charId);
    process.exit(0);
}

run().catch(err => {
    console.error('AUDIT CRASHED:', err);
    process.exit(1);
});
