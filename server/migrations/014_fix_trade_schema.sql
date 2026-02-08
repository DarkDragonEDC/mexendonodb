-- Migration 014: Create/Recreate trade_sessions with correct schema for TradeManager.js
-- This is idempotent and safe for new Supabase projects

DROP TABLE IF EXISTS trade_sessions;

CREATE TABLE trade_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID NOT NULL,
    sender_name VARCHAR(32),
    receiver_id UUID NOT NULL,
    receiver_name VARCHAR(32),
    sender_offer JSONB DEFAULT '{}',
    receiver_offer JSONB DEFAULT '{}',
    sender_accepted BOOLEAN DEFAULT FALSE,
    receiver_accepted BOOLEAN DEFAULT FALSE,
    status VARCHAR(16) DEFAULT 'PENDING',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_trade_sender ON trade_sessions(sender_id);
CREATE INDEX IF NOT EXISTS idx_trade_receiver ON trade_sessions(receiver_id);

ALTER TABLE trade_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role access" ON trade_sessions FOR ALL USING (true);
