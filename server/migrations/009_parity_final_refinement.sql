-- Migration 009: Final Data Parity Refinement (Combat Timers, Dungeon Active Mob)

-- 1. Add timer columns to character_combat
ALTER TABLE character_combat
ADD COLUMN IF NOT EXISTS next_attack_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS mob_next_attack_at TIMESTAMPTZ;

-- 2. Add active_mob column to character_dungeon
ALTER TABLE character_dungeon
ADD COLUMN IF NOT EXISTS active_mob JSONB DEFAULT NULL;

-- 3. Update character_full view (v3)
DROP VIEW IF EXISTS character_full;

CREATE OR REPLACE VIEW character_full AS
SELECT 
    c.*,
    -- Equipment
    e.slot_head, e.slot_chest, e.slot_boots, e.slot_gloves, e.slot_cape,
    e.slot_mainhand, e.slot_offhand,
    e.slot_tool_pickaxe, e.slot_tool_axe, e.slot_tool_rod, e.slot_tool_knife, e.slot_tool_sickle, e.slot_tool_pouch,
    e.slot_food, e.slot_potion,
    -- Activity
    a.activity_type, a.item_id AS activity_item_id, a.actions_remaining, a.started_at AS activity_started_at, a.time_per_action,
    -- Combat
    cb.zone_id, cb.mob_id, cb.mob_health, cb.mob_max_health, cb.kills, cb.total_kills,
    cb.next_attack_at, cb.mob_next_attack_at,
    -- Dungeon
    d.dungeon_id, d.status AS dungeon_status, d.wave AS dungeon_wave, d.active_mob
FROM characters_v2 c
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id
LEFT JOIN character_dungeon d ON d.character_id = c.id;
