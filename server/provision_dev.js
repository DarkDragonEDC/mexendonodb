import { GameManager } from './GameManager.js';

async function provision() {
    const gm = new GameManager();
    const userId = '18cf1e97-281c-4a60-94d7-9302ca950eaf';
    const charId = 'd667c005-6a0b-4283-aa22-68d889a4e65f';
    const charName = '<EternalDev>';

    console.log(`🚀 Provisioning character ${charName} (${charId})...`);

    try {
        const char = await gm.getCharacter(userId, charId);
        if (!char || !char.state) throw new Error("Character not found");

        // 1. Core Parity Data
        char.state.skills.COMBAT = { xp: 15494430520, level: 100 };
        char.state.skills.DUNGEONEERING = { xp: 131734836, level: 100 };
        char.state.skills.RUNE = { xp: 25000000, level: 100 };

        char.state.wallet = { silver: 2039113895, crowns: 3310 };
        char.state.health = 955528;
        char.state.extraInventorySlots = 111;

        // 2. Titles
        char.state.selectedTitle = charName;
        char.state.unlockedTitles = [charName, "<GAME DEV>", "<ABS-PARITY>"];

        // 3. Crowns History
        char.state.crownTransactions = [
            { type: 'IDLE_BONUS', amount: 500, source: 'SYSTEM', balanceAfter: 3310, timestamp: Date.now() },
            { type: 'INITIAL', amount: 2810, source: 'MIGRATION', balanceAfter: 2810, timestamp: Date.now() - 1000 }
        ];

        // 4. Persistence
        gm.markDirty(charId);
        await gm.persistCharacter(charId);

        console.log('✅ Provisioning complete!');
        process.exit(0);
    } catch (e) {
        console.error('❌ Provisioning failed:', e.message);
        process.exit(1);
    }
}

provision();
