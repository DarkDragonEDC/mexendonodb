-- View for Total Level Ranking
CREATE OR REPLACE VIEW view_leaderboard_total_level AS
SELECT 
    c.id,
    c.name,
    c.is_ironman,
    COALESCE(SUM(cs.level), 0) as total_level,
    COALESCE(SUM(cs.xp), 0) as total_xp
FROM characters_v2 c
LEFT JOIN character_skills cs ON c.id = cs.character_id
GROUP BY c.id, c.name, c.is_ironman;
