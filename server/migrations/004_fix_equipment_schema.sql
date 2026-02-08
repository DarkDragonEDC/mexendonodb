-- Migration 004: Fix Equipment Schema

-- 0. Drop the dependent view FIRST
DROP VIEW IF EXISTS character_full;

-- 1. Rename weapon -> mainhand
ALTER TABLE character_equipment RENAME COLUMN slot_weapon TO slot_mainhand;

-- 2. Drop unused slots
ALTER TABLE character_equipment
DROP COLUMN IF EXISTS slot_legs,
DROP COLUMN IF EXISTS slot_ring,
DROP COLUMN IF EXISTS slot_amulet;

-- 3. Add missing tool slot
ALTER TABLE character_equipment
ADD COLUMN IF NOT EXISTS slot_tool_pouch VARCHAR(64);

-- 4. Recreate the View
CREATE OR REPLACE VIEW character_full AS
SELECT 
    c.*,
    e.slot_head, e.slot_chest, e.slot_boots, e.slot_gloves, e.slot_cape,
    e.slot_mainhand, e.slot_offhand,
    e.slot_tool_pickaxe, e.slot_tool_axe, e.slot_tool_rod, e.slot_tool_knife, e.slot_tool_sickle, e.slot_tool_pouch,
    e.slot_food, e.slot_potion,
    a.activity_type, a.item_id AS activity_item_id, a.actions_remaining, a.started_at AS activity_started_at, a.time_per_action,
    cb.zone_id, cb.mob_id, cb.mob_health, cb.mob_max_health, cb.kills, cb.total_kills
FROM characters_v2 c
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id;
