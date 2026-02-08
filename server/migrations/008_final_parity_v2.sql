-- Migration 008: Final Data Parity V2 (Health, Claims, Automation)

-- 1. Update characters_v2 with new scalar fields
ALTER TABLE characters_v2
ADD COLUMN IF NOT EXISTS health INTEGER DEFAULT 100,
ADD COLUMN IF NOT EXISTS claims JSONB DEFAULT '[]'::jsonb,
ADD COLUMN IF NOT EXISTS selected_title TEXT;

-- 2. Update character_dungeon with automation fields
ALTER TABLE character_dungeon
ADD COLUMN IF NOT EXISTS auto_repeat BOOLEAN DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS time_left INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS repeat_count INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS initial_repeats INTEGER DEFAULT 0;

-- 3. Update character_full view (latest version)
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
    cb.zone_id, cb.mob_id, cb.mob_health, cb.mob_max_health, cb.kills, cb.total_kills
FROM characters_v2 c
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id;
