-- =============================================================
-- ETERNALIDLE - NORMALIZED DATABASE SCHEMA
-- Migration 001: Create normalized tables from monolithic JSON
-- =============================================================

-- 1. CHARACTERS (main table - lightweight, ~500 bytes)
-- Only contains frequently accessed data
CREATE TABLE IF NOT EXISTS characters_v2 (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    name VARCHAR(32) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_saved TIMESTAMPTZ DEFAULT NOW(),
    is_ironman BOOLEAN DEFAULT FALSE,
    crowns INTEGER DEFAULT 0,
    silver BIGINT DEFAULT 0,
    -- Core stats (frequently accessed for combat calculations)
    stat_str INTEGER DEFAULT 0,
    stat_agi INTEGER DEFAULT 0,
    stat_int INTEGER DEFAULT 0,
    -- Membership info
    membership_tier VARCHAR(16) DEFAULT NULL,
    membership_expires_at TIMESTAMPTZ DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_characters_v2_user ON characters_v2(user_id);
CREATE INDEX IF NOT EXISTS idx_characters_v2_name ON characters_v2(name);

-- 2. CHARACTER_SKILLS (~50 bytes per skill)
CREATE TABLE IF NOT EXISTS character_skills (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    skill_id VARCHAR(32) NOT NULL,
    level INTEGER DEFAULT 1,
    xp INTEGER DEFAULT 0,
    UNIQUE(character_id, skill_id)
);

CREATE INDEX IF NOT EXISTS idx_skills_char ON character_skills(character_id);

-- 3. CHARACTER_INVENTORY (~30 bytes per item stack)
-- Separate table for inventory items - loaded on demand
CREATE TABLE IF NOT EXISTS character_inventory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    item_id VARCHAR(64) NOT NULL,
    quantity INTEGER DEFAULT 0,
    quality INTEGER DEFAULT 0,
    stars INTEGER DEFAULT 0,
    UNIQUE(character_id, item_id, quality, stars)
);

CREATE INDEX IF NOT EXISTS idx_inv_char ON character_inventory(character_id);
CREATE INDEX IF NOT EXISTS idx_inv_item ON character_inventory(item_id);

-- 4. CHARACTER_EQUIPMENT (~200 bytes total)
-- Single row per character with all equipment slots
CREATE TABLE IF NOT EXISTS character_equipment (
    character_id UUID PRIMARY KEY REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    slot_head VARCHAR(64),
    slot_chest VARCHAR(64),
    slot_legs VARCHAR(64),
    slot_boots VARCHAR(64),
    slot_gloves VARCHAR(64),
    slot_cape VARCHAR(64),
    slot_weapon VARCHAR(64),
    slot_offhand VARCHAR(64),
    slot_ring VARCHAR(64),
    slot_amulet VARCHAR(64),
    slot_tool_pickaxe VARCHAR(64),
    slot_tool_axe VARCHAR(64),
    slot_tool_rod VARCHAR(64),
    slot_tool_knife VARCHAR(64),
    slot_tool_sickle VARCHAR(64),
    slot_food VARCHAR(64),
    slot_potion VARCHAR(64)
);

-- 5. CHARACTER_RUNES (~50 bytes per rune)
CREATE TABLE IF NOT EXISTS character_runes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    rune_type VARCHAR(32) NOT NULL,
    tier INTEGER DEFAULT 1,
    stars INTEGER DEFAULT 0,
    slot VARCHAR(16) DEFAULT NULL,
    is_equipped BOOLEAN DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_runes_char ON character_runes(character_id);

-- 6. CHARACTER_ACTIVITY (~300 bytes - current activity state)
CREATE TABLE IF NOT EXISTS character_activity (
    character_id UUID PRIMARY KEY REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    activity_type VARCHAR(32),
    item_id VARCHAR(64),
    actions_remaining INTEGER DEFAULT 0,
    started_at TIMESTAMPTZ,
    time_per_action FLOAT DEFAULT 3.0
);

-- 7. CHARACTER_COMBAT (~400 bytes - combat state)
CREATE TABLE IF NOT EXISTS character_combat (
    character_id UUID PRIMARY KEY REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    zone_id VARCHAR(32),
    mob_id VARCHAR(32),
    mob_health INTEGER DEFAULT 0,
    mob_max_health INTEGER DEFAULT 0,
    kills INTEGER DEFAULT 0,
    total_kills BIGINT DEFAULT 0,
    last_combat_at TIMESTAMPTZ
);

-- 8. CHARACTER_DUNGEON (~500 bytes - dungeon state)
CREATE TABLE IF NOT EXISTS character_dungeon (
    character_id UUID PRIMARY KEY REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    dungeon_id VARCHAR(32),
    tier INTEGER DEFAULT 1,
    current_floor INTEGER DEFAULT 0,
    current_room INTEGER DEFAULT 0,
    state JSONB DEFAULT '{}',
    started_at TIMESTAMPTZ
);

-- 9. CHARACTER_STATS (additional stats and counters)
CREATE TABLE IF NOT EXISTS character_stats (
    character_id UUID PRIMARY KEY REFERENCES characters_v2(id) ON DELETE CASCADE,
    character_name VARCHAR(32),
    total_items_gathered BIGINT DEFAULT 0,
    total_items_crafted BIGINT DEFAULT 0,
    total_dungeons_completed INTEGER DEFAULT 0,
    highest_dungeon_tier INTEGER DEFAULT 0,
    playtime_seconds BIGINT DEFAULT 0
);

-- =============================================================
-- RLS (Row Level Security) Policies
-- =============================================================

ALTER TABLE characters_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_equipment ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_runes ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_combat ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_dungeon ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_stats ENABLE ROW LEVEL SECURITY;

-- Allow service role full access (server-side)
CREATE POLICY "Service role full access" ON characters_v2 FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_skills FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_inventory FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_equipment FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_runes FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_activity FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_combat FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_dungeon FOR ALL USING (true);
CREATE POLICY "Service role full access" ON character_stats FOR ALL USING (true);

-- =============================================================
-- VIEWS (for easier querying)
-- =============================================================

-- View to get character with all core data (replaces old single-table query)
CREATE OR REPLACE VIEW character_full AS
SELECT 
    c.*,
    e.slot_head, e.slot_chest, e.slot_legs, e.slot_boots, e.slot_gloves,
    e.slot_cape, e.slot_weapon, e.slot_offhand, e.slot_ring, e.slot_amulet,
    e.slot_tool_pickaxe, e.slot_tool_axe, e.slot_tool_rod, e.slot_tool_knife, e.slot_tool_sickle,
    e.slot_food, e.slot_potion,
    a.activity_type, a.item_id AS activity_item_id, a.actions_remaining, a.started_at AS activity_started_at, a.time_per_action,
    cb.zone_id, cb.mob_id, cb.mob_health, cb.mob_max_health, cb.kills, cb.total_kills
FROM characters_v2 c
LEFT JOIN character_equipment e ON e.character_id = c.id
LEFT JOIN character_activity a ON a.character_id = c.id
LEFT JOIN character_combat cb ON cb.character_id = c.id;

-- =============================================================
-- FUNCTIONS (for atomic operations)
-- =============================================================

-- Function to add items to inventory (handles upsert)
CREATE OR REPLACE FUNCTION add_inventory_item(
    p_character_id UUID,
    p_item_id VARCHAR(64),
    p_quantity INTEGER,
    p_quality INTEGER DEFAULT 0,
    p_stars INTEGER DEFAULT 0
) RETURNS void AS $$
BEGIN
    INSERT INTO character_inventory (character_id, item_id, quantity, quality, stars)
    VALUES (p_character_id, p_item_id, p_quantity, p_quality, p_stars)
    ON CONFLICT (character_id, item_id, quality, stars)
    DO UPDATE SET quantity = character_inventory.quantity + EXCLUDED.quantity;
END;
$$ LANGUAGE plpgsql;

-- Function to remove items from inventory
CREATE OR REPLACE FUNCTION remove_inventory_item(
    p_character_id UUID,
    p_item_id VARCHAR(64),
    p_quantity INTEGER,
    p_quality INTEGER DEFAULT 0,
    p_stars INTEGER DEFAULT 0
) RETURNS BOOLEAN AS $$
DECLARE
    current_qty INTEGER;
BEGIN
    SELECT quantity INTO current_qty 
    FROM character_inventory 
    WHERE character_id = p_character_id 
      AND item_id = p_item_id 
      AND quality = p_quality 
      AND stars = p_stars;
    
    IF current_qty IS NULL OR current_qty < p_quantity THEN
        RETURN FALSE;
    END IF;
    
    UPDATE character_inventory 
    SET quantity = quantity - p_quantity
    WHERE character_id = p_character_id 
      AND item_id = p_item_id 
      AND quality = p_quality 
      AND stars = p_stars;
    
    -- Clean up empty stacks
    DELETE FROM character_inventory 
    WHERE character_id = p_character_id 
      AND item_id = p_item_id 
      AND quality = p_quality 
      AND stars = p_stars 
      AND quantity <= 0;
    
    RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- Function to add XP to a skill
CREATE OR REPLACE FUNCTION add_skill_xp(
    p_character_id UUID,
    p_skill_id VARCHAR(32),
    p_xp INTEGER
) RETURNS TABLE(new_level INTEGER, new_xp INTEGER, leveled_up BOOLEAN) AS $$
DECLARE
    current_level INTEGER;
    current_xp INTEGER;
    xp_for_next INTEGER;
BEGIN
    -- Get current skill data
    SELECT level, xp INTO current_level, current_xp
    FROM character_skills
    WHERE character_id = p_character_id AND skill_id = p_skill_id;
    
    IF current_level IS NULL THEN
        -- Skill doesn't exist, create it
        INSERT INTO character_skills (character_id, skill_id, level, xp)
        VALUES (p_character_id, p_skill_id, 1, p_xp);
        RETURN QUERY SELECT 1, p_xp, FALSE;
        RETURN;
    END IF;
    
    -- Add XP
    current_xp := current_xp + p_xp;
    
    -- Check for level up (simplified - real formula should be in application code)
    xp_for_next := current_level * 100; -- Simplified formula
    
    IF current_xp >= xp_for_next THEN
        current_level := current_level + 1;
        current_xp := current_xp - xp_for_next;
        
        UPDATE character_skills 
        SET level = current_level, xp = current_xp
        WHERE character_id = p_character_id AND skill_id = p_skill_id;
        
        RETURN QUERY SELECT current_level, current_xp, TRUE;
    ELSE
        UPDATE character_skills 
        SET xp = current_xp
        WHERE character_id = p_character_id AND skill_id = p_skill_id;
        
        RETURN QUERY SELECT current_level, current_xp, FALSE;
    END IF;
END;
$$ LANGUAGE plpgsql;
