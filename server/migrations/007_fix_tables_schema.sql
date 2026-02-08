-- Migration 007: Fix schema mismatches for dungeon and activity

-- 1. Fix character_dungeon
ALTER TABLE character_dungeon
ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'WALKING',
ADD COLUMN IF NOT EXISTS wave INTEGER DEFAULT 1,
ADD COLUMN IF NOT EXISTS wave_started_at TIMESTAMPTZ DEFAULT NOW(),
ADD COLUMN IF NOT EXISTS max_waves INTEGER DEFAULT 5,
ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- 2. Fix character_activity
ALTER TABLE character_activity
ADD COLUMN IF NOT EXISTS item_id TEXT,
ADD COLUMN IF NOT EXISTS time_per_action INTEGER DEFAULT 3;

-- Rename target_id to item_id if it exists and item_id is null (optional data recovery)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='character_activity' AND column_name='target_id') THEN
        UPDATE character_activity SET item_id = target_id WHERE item_id IS NULL;
    END IF;
END $$;
