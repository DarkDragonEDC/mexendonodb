-- =============================================================
-- ETERNALIDLE - AUXILIARY TABLES
-- Migration 002: Create other game tables
-- =============================================================

-- 1. USER_SESSIONS (for tracking active sessions)
CREATE TABLE IF NOT EXISTS user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    character_id UUID,
    character_name VARCHAR(32),
    socket_id VARCHAR(64),
    connected_at TIMESTAMPTZ DEFAULT NOW(),
    disconnected_at TIMESTAMPTZ,
    ip_address VARCHAR(45)
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_char ON user_sessions(character_id);

-- 2. MESSAGES (chat history)
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    character_id UUID,
    character_name VARCHAR(32),
    content TEXT NOT NULL,
    channel VARCHAR(16) DEFAULT 'global',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id);

-- 3. COMBAT_HISTORY (combat logs)
CREATE TABLE IF NOT EXISTS combat_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL,
    character_name VARCHAR(32),
    zone_id VARCHAR(32),
    mob_id VARCHAR(32),
    kills INTEGER DEFAULT 0,
    xp_gained INTEGER DEFAULT 0,
    loot JSONB DEFAULT '{}',
    duration_seconds INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_combat_char ON combat_history(character_id, created_at DESC);

-- 4. DUNGEON_HISTORY (dungeon run logs)
CREATE TABLE IF NOT EXISTS dungeon_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    character_id UUID NOT NULL,
    character_name VARCHAR(32),
    dungeon_id VARCHAR(32),
    tier INTEGER,
    floors_completed INTEGER DEFAULT 0,
    success BOOLEAN DEFAULT FALSE,
    loot JSONB DEFAULT '{}',
    duration_seconds INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dungeon_char ON dungeon_history(character_id, created_at DESC);

-- 5. TRADE_SESSIONS (player trades)
CREATE TABLE IF NOT EXISTS trade_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player1_id UUID NOT NULL,
    player1_name VARCHAR(32),
    player2_id UUID NOT NULL,
    player2_name VARCHAR(32),
    player1_offer JSONB DEFAULT '{}',
    player2_offer JSONB DEFAULT '{}',
    player1_confirmed BOOLEAN DEFAULT FALSE,
    player2_confirmed BOOLEAN DEFAULT FALSE,
    status VARCHAR(16) DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_trade_players ON trade_sessions(player1_id, player2_id);

-- 6. MARKET_LISTINGS (player market)
CREATE TABLE IF NOT EXISTS market_listings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_id UUID NOT NULL,
    seller_name VARCHAR(32),
    item_id VARCHAR(64) NOT NULL,
    quantity INTEGER DEFAULT 1,
    quality INTEGER DEFAULT 0,
    stars INTEGER DEFAULT 0,
    price_silver BIGINT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    sold_at TIMESTAMPTZ,
    buyer_id UUID
);

CREATE INDEX IF NOT EXISTS idx_market_seller ON market_listings(seller_id);
CREATE INDEX IF NOT EXISTS idx_market_item ON market_listings(item_id);
CREATE INDEX IF NOT EXISTS idx_market_active ON market_listings(expires_at) WHERE sold_at IS NULL;

-- 7. GLOBAL_STATS (server-wide statistics)
CREATE TABLE IF NOT EXISTS global_stats (
    id INTEGER PRIMARY KEY DEFAULT 1,
    total_silver_in_circulation BIGINT DEFAULT 0,
    total_items_crafted BIGINT DEFAULT 0,
    total_mobs_killed BIGINT DEFAULT 0,
    total_dungeons_completed BIGINT DEFAULT 0,
    tax_collected BIGINT DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Insert default row if not exists
INSERT INTO global_stats (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- =============================================================
-- RLS Policies
-- =============================================================

ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE combat_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE dungeon_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE trade_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE market_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE global_stats ENABLE ROW LEVEL SECURITY;

-- Allow service role full access
CREATE POLICY "Service role access" ON user_sessions FOR ALL USING (true);
CREATE POLICY "Service role access" ON messages FOR ALL USING (true);
CREATE POLICY "Service role access" ON combat_history FOR ALL USING (true);
CREATE POLICY "Service role access" ON dungeon_history FOR ALL USING (true);
CREATE POLICY "Service role access" ON trade_sessions FOR ALL USING (true);
CREATE POLICY "Service role access" ON market_listings FOR ALL USING (true);
CREATE POLICY "Service role access" ON global_stats FOR ALL USING (true);

-- =============================================================
-- Also create the original characters table for compatibility
-- =============================================================

CREATE TABLE IF NOT EXISTS characters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    name VARCHAR(32) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_saved TIMESTAMPTZ DEFAULT NOW(),
    is_ironman BOOLEAN DEFAULT FALSE,
    state JSONB DEFAULT '{}',
    current_activity JSONB,
    activity_started_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_characters_user ON characters(user_id);
CREATE INDEX IF NOT EXISTS idx_characters_name ON characters(name);

ALTER TABLE characters ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role access" ON characters FOR ALL USING (true);
