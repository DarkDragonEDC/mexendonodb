-- Migration 005: Add missing data tables and columns for full game state

-- 1. Add scalar columns to characters_v2
ALTER TABLE characters_v2
ADD COLUMN IF NOT EXISTS inventory_slots INTEGER DEFAULT 20,
ADD COLUMN IF NOT EXISTS extra_inventory_slots INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS daily_spin_count INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS last_daily_spin TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS cosmetic_frame VARCHAR(64) DEFAULT 'wooden',
ADD COLUMN IF NOT EXISTS cosmetic_title VARCHAR(64) DEFAULT 'Novice',
ADD COLUMN IF NOT EXISTS pending_name_change BOOLEAN DEFAULT FALSE;

-- 2. Character Buffs
CREATE TABLE IF NOT EXISTS character_buffs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    buff_id VARCHAR(64) NOT NULL,
    value FLOAT DEFAULT 0,
    source VARCHAR(64), -- e.g. "POTION", "MEMBERSHIP", "GLOBAL"
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buffs_char ON character_buffs(character_id);

-- 3. Character Notifications (Persisting HUD messages)
CREATE TABLE IF NOT EXISTS character_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    type VARCHAR(32) NOT NULL, -- "SUCCESS", "LEVEL_UP", "WARNING"
    message TEXT NOT NULL,
    read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    -- Auto-cleanup: We might want a cron job later, but for now we insert
    client_timestamp BIGINT -- Optional: to keep sync with client ID logic
);

CREATE INDEX IF NOT EXISTS idx_notifications_char ON character_notifications(character_id, created_at DESC);

-- 4. Unlocked Titles
CREATE TABLE IF NOT EXISTS character_titles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    title_id VARCHAR(64) NOT NULL,
    unlocked_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(character_id, title_id)
);

-- 5. Crown Transactions (History)
CREATE TABLE IF NOT EXISTS character_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL REFERENCES characters_v2(id) ON DELETE CASCADE,
    type VARCHAR(32) NOT NULL, -- "PURCHASE", "ADD", "SPEND"
    amount INTEGER NOT NULL,
    source VARCHAR(64), -- "DAILY_SPIN", "SHOP", "ADMIN"
    item_id VARCHAR(64), -- If purchase
    balance_after INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_char ON character_transactions(character_id, created_at DESC);

-- 6. Enable RLS (Service Role Access)
ALTER TABLE character_buffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_titles ENABLE ROW LEVEL SECURITY;
ALTER TABLE character_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role access" ON character_buffs FOR ALL USING (true);
CREATE POLICY "Service role access" ON character_notifications FOR ALL USING (true);
CREATE POLICY "Service role access" ON character_titles FOR ALL USING (true);
CREATE POLICY "Service role access" ON character_transactions FOR ALL USING (true);

-- 7. Update View if needed (Optional: add these to character_full if desired, but might be too heavy)
-- We will keep character_full as is for now, or update it if specific HUD needs it.
-- Let's update it to include the scalars at least.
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
