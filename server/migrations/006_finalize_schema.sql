-- Migration 006: Finalize schema for 100% data parity

-- 1. Add membership_started_at to characters_v2
ALTER TABLE characters_v2
ADD COLUMN IF NOT EXISTS membership_started_at TIMESTAMPTZ;

-- 2. Add crown_purchases (JSONB) to characters_v2 for aggregate purchase history
ALTER TABLE characters_v2
ADD COLUMN IF NOT EXISTS crown_purchases JSONB DEFAULT '{}'::jsonb;

-- 3. Ensure character_dungeon state is JSONB (it already is, but just in case we need more specific indices or constraints, we leave it as is).
-- The `state` column in `character_dungeon` will hold the `lootLog`.

-- 4. Update the view to include these new columns if needed, but they are scalar on characters_v2 so they are automatically available if selecting * from characters_v2.
-- However, character_full view explicitly selects columns. Let's update it one last time to be sure.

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
