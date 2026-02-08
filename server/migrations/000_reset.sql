-- =============================================================
-- ETERNALIDLE - RESET TEST DATABASE
-- Run this FIRST, then run 001 and 002 migrations
-- =============================================================

-- Drop all existing tables (in correct order due to foreign keys)
DROP TABLE IF EXISTS character_skills CASCADE;
DROP TABLE IF EXISTS character_inventory CASCADE;
DROP TABLE IF EXISTS character_equipment CASCADE;
DROP TABLE IF EXISTS character_runes CASCADE;
DROP TABLE IF EXISTS character_activity CASCADE;
DROP TABLE IF EXISTS character_combat CASCADE;
DROP TABLE IF EXISTS character_dungeon CASCADE;
DROP TABLE IF EXISTS character_stats CASCADE;
DROP TABLE IF EXISTS characters_v2 CASCADE;

DROP TABLE IF EXISTS user_sessions CASCADE;
DROP TABLE IF EXISTS messages CASCADE;
DROP TABLE IF EXISTS combat_history CASCADE;
DROP TABLE IF EXISTS dungeon_history CASCADE;
DROP TABLE IF EXISTS trade_sessions CASCADE;
DROP TABLE IF EXISTS market_listings CASCADE;
DROP TABLE IF EXISTS global_stats CASCADE;
DROP TABLE IF EXISTS characters CASCADE;

-- Drop views
DROP VIEW IF EXISTS character_full CASCADE;

-- Drop functions
DROP FUNCTION IF EXISTS add_inventory_item CASCADE;
DROP FUNCTION IF EXISTS remove_inventory_item CASCADE;
DROP FUNCTION IF EXISTS add_skill_xp CASCADE;

-- Done! Now run 001_normalized_schema.sql and 002_auxiliary_tables.sql
