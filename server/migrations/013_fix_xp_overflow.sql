-- Migration 013: Fix XP Overflow for Skills
-- Upgrading character_skills.xp to BIGINT to handle values > 2B

ALTER TABLE character_skills 
ALTER COLUMN xp TYPE BIGINT;

-- Update the view to ensure it reflects current schema (though BIGINT should be transparent)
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
    -- Dungeon
    d.dungeon_id, d.tier AS dungeon_tier, d.current_floor, d.current_room, d.wave AS dungeon_wave, d.max_waves AS dungeon_max_waves,
    d.auto_repeat, d.time_left, d.repeat_count, d.initial_repeats, d.active AS dungeon_active, d.wave_started_at AS dungeon_wave_started_at
FROM characters_v2 c
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id
LEFT JOIN character_dungeon d ON d.character_id = c.id;
