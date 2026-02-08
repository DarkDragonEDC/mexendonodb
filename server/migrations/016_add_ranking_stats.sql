-- Add ranking stats to characters_v2
ALTER TABLE characters_v2 ADD COLUMN IF NOT EXISTS total_kills BIGINT DEFAULT 0;
ALTER TABLE characters_v2 ADD COLUMN IF NOT EXISTS dungeons_cleared BIGINT DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_characters_v2_total_kills ON characters_v2(total_kills DESC);
CREATE INDEX IF NOT EXISTS idx_characters_v2_dungeons_cleared ON characters_v2(dungeons_cleared DESC);
