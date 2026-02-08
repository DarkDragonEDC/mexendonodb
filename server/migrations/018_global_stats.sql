-- Create Global Stats Table (Assumes ID is Integer based on error)
CREATE TABLE IF NOT EXISTS global_stats (
    id SERIAL PRIMARY KEY,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Add column safely if it doesn't exist
ALTER TABLE global_stats ADD COLUMN IF NOT EXISTS total_market_tax BIGINT DEFAULT 0;

-- Insert initial record with ID 1 (Standard for singleton config tables)
INSERT INTO global_stats (id, total_market_tax)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

-- Create RPC for atomic increment using ID 1
CREATE OR REPLACE FUNCTION increment_global_tax(amount BIGINT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE global_stats
  SET total_market_tax = COALESCE(total_market_tax, 0) + amount,
      updated_at = NOW()
  WHERE id = 1;
END;
$$;
