-- Migration 010: Absolute Data Parity (Dungeon Transients, Buff Extras, Rune Metadata)

-- 1. Add missing dungeon transient columns
ALTER TABLE character_dungeon
ADD COLUMN IF NOT EXISTS tier INTEGER DEFAULT 1,
ADD COLUMN IF NOT EXISTS active BOOLEAN DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS rewards JSONB DEFAULT '{}',
ADD COLUMN IF NOT EXISTS message TEXT,
ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;

-- 2. Add extra buff bonus columns
ALTER TABLE character_buffs
ADD COLUMN IF NOT EXISTS xp_bonus FLOAT DEFAULT 0,
ADD COLUMN IF NOT EXISTS speed_bonus FLOAT DEFAULT 0;

-- 3. Add rune metadata columns (to reconstruct as objects)
ALTER TABLE character_runes
ADD COLUMN IF NOT EXISTS stars INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS quality INTEGER DEFAULT 0;

-- 4. Update character_full view (v4)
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
    d.dungeon_id, d.status AS dungeon_status, d.wave AS dungeon_wave, d.active_mob, d.tier AS dungeon_tier, d.active AS dungeon_active
FROM characters_v2 c
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id
LEFT JOIN character_dungeon d ON d.character_id = c.id;
