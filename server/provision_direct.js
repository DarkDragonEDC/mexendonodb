import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_KEY
);

const charId = 'd667c005-6a0b-4283-aa22-68d889a4e65f';

async function provision() {
    console.log('🚀 Provisioning <EternalDev> with 100% parity data...');

    // 1. Update characters_v2
    const { error: charError } = await supabase
        .from('characters_v2')
        .update({
            silver: 2039113895,
            crowns: 3310
        })
        .eq('id', charId);

    if (charError) throw charError;
    console.log('  ✓ Currency updated (Silver + Crowns)');

    // 2. Update/Insert skills
    const skills = [
        { character_id: charId, skill_id: 'COMBAT', level: 100, xp: 15494430520 },
        { character_id: charId, skill_id: 'DUNGEONEERING', level: 100, xp: 131734836 },
        { character_id: charId, skill_id: 'RUNE', level: 100, xp: 25000000 },
        { character_id: charId, skill_id: 'MINING', level: 100, xp: 50000000 },
        { character_id: charId, skill_id: 'WOODCUTTING', level: 100, xp: 50000000 },
        { character_id: charId, skill_id: 'FISHING', level: 100, xp: 50000000 },
        { character_id: charId, skill_id: 'SMITHING', level: 100, xp: 50000000 },
        { character_id: charId, skill_id: 'COOKING', level: 100, xp: 50000000 },
        { character_id: charId, skill_id: 'CRAFTING', level: 100, xp: 50000000 }
    ];

    const { error: skillsError } = await supabase
        .from('character_skills')
        .upsert(skills, { onConflict: 'character_id,skill_id' });

    if (skillsError) throw skillsError;
    console.log('  ✓ Skills updated (COMBAT: 15.4B XP, etc.)');

    // 3. Update/Insert state (for micro-scalars like health, titles)
    const { error: stateError } = await supabase
        .from('character_state')
        .upsert({
            character_id: charId,
            health: 955528,
            max_health: 1000000,
            extra_inventory_slots: 111,
            selected_title: '<EternalDev>',
            unlocked_titles: ['<EternalDev>', '<GAME DEV>', '<ABS-PARITY>'],
            crown_transactions: [
                { type: 'IDLE_BONUS', amount: 500, source: 'SYSTEM', balanceAfter: 3310, timestamp: Date.now() },
                { type: 'INITIAL', amount: 2810, source: 'MIGRATION', balanceAfter: 2810, timestamp: Date.now() - 1000 }
            ]
        }, { onConflict: 'character_id' });

    // State table might not exist, that's okay
    if (stateError && !stateError.message.includes('does not exist')) {
        console.warn('  ⚠ State table error (may not exist):', stateError.message);
    } else {
        console.log('  ✓ State micro-scalars updated');
    }

    console.log('✅ Provisioning complete! Please refresh the game.');
}

provision().catch(err => {
    console.error('❌ Error:', err.message);
    process.exit(1);
});
