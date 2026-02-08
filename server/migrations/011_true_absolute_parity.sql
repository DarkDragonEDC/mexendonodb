-- Migration 011: True Absolute Data Parity (JSONB Equipment, Stats-Based TotalKills)

-- 0. DROP VIEW FIRST to allow column type changes
DROP VIEW IF EXISTS character_full;

-- 1. Convert character_equipment columns to JSONB to store full objects
ALTER TABLE character_equipment
ALTER COLUMN slot_head TYPE JSONB USING jsonb_build_object('id', slot_head, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_chest TYPE JSONB USING jsonb_build_object('id', slot_chest, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_boots TYPE JSONB USING jsonb_build_object('id', slot_boots, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_gloves TYPE JSONB USING jsonb_build_object('id', slot_gloves, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_cape TYPE JSONB USING jsonb_build_object('id', slot_cape, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_mainhand TYPE JSONB USING jsonb_build_object('id', slot_mainhand, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_offhand TYPE JSONB USING jsonb_build_object('id', slot_offhand, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_tool_pickaxe TYPE JSONB USING jsonb_build_object('id', slot_tool_pickaxe, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_tool_axe TYPE JSONB USING jsonb_build_object('id', slot_tool_axe, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_tool_rod TYPE JSONB USING jsonb_build_object('id', slot_tool_rod, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_tool_knife TYPE JSONB USING jsonb_build_object('id', slot_tool_knife, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_tool_sickle TYPE JSONB USING jsonb_build_object('id', slot_tool_sickle, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_tool_pouch TYPE JSONB USING jsonb_build_object('id', slot_tool_pouch, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_food TYPE JSONB USING jsonb_build_object('id', slot_food, 'stars', 0, 'amount', 1, 'quality', 0),
ALTER COLUMN slot_potion TYPE JSONB USING jsonb_build_object('id', slot_potion, 'stars', 0, 'amount', 1, 'quality', 0);

-- 2. Move total_kills to character_stats (currently in character_combat)
ALTER TABLE character_stats
ADD COLUMN IF NOT EXISTS total_kills BIGINT DEFAULT 0;

-- Migrate existing data
UPDATE character_stats s
SET total_kills = cb.total_kills
FROM character_combat cb
WHERE cb.character_id = s.character_id;

-- 3. Add legacy_id to character_notifications
ALTER TABLE character_notifications
ADD COLUMN IF NOT EXISTS legacy_id NUMERIC;

-- 4. Recreate character_full view (v5)
CREATE OR REPLACE VIEW character_full AS
SELECT 
    c.*,
    -- Stats with TotalKills
    s.total_kills AS stats_total_kills,
    -- Equipment (Now JSONB)
    e.slot_head, e.slot_chest, e.slot_boots, e.slot_gloves, e.slot_cape,
    e.slot_mainhand, e.slot_offhand,
    e.slot_tool_pickaxe, e.slot_tool_axe, e.slot_tool_rod, e.slot_tool_knife, e.slot_tool_sickle, e.slot_tool_pouch,
    e.slot_food, e.slot_potion,
    -- Activity
    a.activity_type, a.item_id AS activity_item_id, a.actions_remaining, a.started_at AS activity_started_at, a.time_per_action,
    -- Combat
    cb.zone_id, cb.mob_id, cb.mob_health, cb.mob_max_health, cb.kills,
    cb.next_attack_at, cb.mob_next_attack_at,
    -- Dungeon
    d.dungeon_id, d.status AS dungeon_status, d.wave AS dungeon_wave, d.active_mob, d.tier AS dungeon_tier, d.active AS dungeon_active
FROM characters_v2 c
LEFT JOIN character_stats s ON s.character_id = c.id
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id
LEFT JOIN character_dungeon d ON d.character_id = c.id;
