-- Run after R07 checks in the disposable browser CI database.
START TRANSACTION;
SET @alpha = (SELECT F_00 FROM T_30_01_06 WHERE F_01 = 'R07_ALPHA');
-- R05.02: keep the unlocated PS company-owned but remove its sole system link.
DELETE FROM T_30_01_13 WHERE F_01 = (SELECT F_00 FROM T_30_02_04 WHERE F_01 = 'R0502_PS') AND F_02 = @alpha;
-- Reuse the station's owner, location, type and status for a system-only facility.
INSERT INTO T_30_02_04 (F_01, F_02, F_08, F_09, F_12, F_13, A_01)
    SELECT 'P101_SYSTEM_ONLY', 'P101 system-only facility', F_08, F_09, F_12, F_13, 0
    FROM T_30_02_04 WHERE F_01 = 'R07_STATION';
SET @system_only = LAST_INSERT_ID();
INSERT INTO T_30_01_13 (F_01, F_02) VALUES (@system_only, @alpha);
-- Temporary P1-02 classifications. These are synthetic presentation cases, not physical qualification.
INSERT INTO T_10_03_09 (F_01, F_04, F_10) VALUES
    ('GN', 'Natural gas', TRUE), ('PB', 'Crude oil', TRUE), ('COND', 'Condensate', TRUE),
    ('GPL', 'LPG', TRUE), ('P102_INACTIVE', 'Inactive test product', FALSE);
UPDATE T_30_01_06 SET F_07 = (SELECT F_00 FROM T_10_03_09 WHERE F_01 = 'GN') WHERE F_00 = @alpha;
INSERT INTO T_30_01_02 (F_01, F_04, F_05) VALUES
    ('GAS_TRANSMISSION', 'Gas transmission', TRUE), ('LIQUID_TRANSMISSION', 'Liquid transmission', TRUE);
UPDATE T_30_01_07 SET F_22 = (SELECT F_00 FROM T_30_01_02 WHERE F_01 = 'GAS_TRANSMISSION') WHERE F_01 = 'R07_PIPE';
UPDATE T_30_01_07 SET F_22 = (SELECT F_00 FROM T_30_01_02 WHERE F_01 = 'LIQUID_TRANSMISSION') WHERE F_01 = 'R07_BRANCH';
INSERT INTO T_30_02_01 (F_01, F_03, F_04, F_05, A_01) VALUES
    ('CS', 'Station de compression', 'Compression station', TRUE, 0),
    ('DT', 'Terminal de distribution', 'Distribution terminal', TRUE, 0),
    ('P104D_PROD', 'Site de production', 'Production site', TRUE, 0),
    ('P104D_OTHER_STATION', 'Station synthétique', 'Synthetic station', TRUE, 0);
-- Base records only: classification and geographic publication are performed through HTTP.
INSERT INTO T_10_03_01 (F_01, F_04, F_05) VALUES ('DZA', 'Synthetic Algeria', TRUE);
SET @country = LAST_INSERT_ID();
INSERT INTO T_10_03_04 (F_01, F_04, F_05, F_06) VALUES ('P104D_STATE', 'Synthetic state', TRUE, @country);
SET @state = LAST_INSERT_ID();
INSERT INTO T_10_03_05 (F_01, F_04, F_05, F_06) VALUES ('P104D_DISTRICT', 'Synthetic district', TRUE, @state);
SET @district = LAST_INSERT_ID();
INSERT INTO T_10_03_06 (F_01, F_03, F_04, F_05, F_07) VALUES
    ('P104D_CITY', 'Ville synthétique', 'Synthetic city', TRUE, @district);
-- Two additional connected facilities without locations: exercise grouping without altering map fit.
INSERT INTO T_30_02_04 (F_01, F_02, F_09, F_12, F_13, A_01)
    SELECT 'P104D_PRODUCTION', 'Synthetic production site', F_09,
        (SELECT F_00 FROM T_30_02_01 WHERE F_01 = 'P104D_PROD'), F_13, 0
    FROM T_30_02_04 WHERE F_01 = 'R07_STATION';
SET @production = LAST_INSERT_ID();
INSERT INTO T_30_02_04 (F_01, F_02, F_09, F_12, F_13, A_01)
    SELECT 'P104D_STATION', 'Synthetic other station', F_09,
        (SELECT F_00 FROM T_30_02_01 WHERE F_01 = 'P104D_OTHER_STATION'), F_13, 0
    FROM T_30_02_04 WHERE F_01 = 'R07_STATION';
SET @other_station = LAST_INSERT_ID();
INSERT INTO T_30_01_10 (F_01, F_02, F_03) VALUES ('P104D_PROD_NODE', 'Synthetic production node', @production);
SET @prod_node = LAST_INSERT_ID();
INSERT INTO T_30_01_10 (F_01, F_02, F_03) VALUES ('P104D_STATION_NODE', 'Synthetic station node', @other_station);
SET @other_node = LAST_INSERT_ID();
-- Connect via the existing segment-linked edge relationship without changing endpoint facilities.
INSERT INTO T_30_01_11 (F_01, F_02, F_03, F_04, F_05, F_06, F_07)
    SELECT 'P104D_PROD_EDGE', F_02, @prod_node, F_04, F_05, F_06, F_07
    FROM T_30_01_11 WHERE F_01 = 'R07_MAIN_EDGE';
INSERT INTO T_30_01_11 (F_01, F_02, F_03, F_04, F_05, F_06, F_07)
    SELECT 'P104D_STATION_EDGE', F_02, @other_node, F_04, F_05, F_06, F_07
    FROM T_30_01_11 WHERE F_01 = 'R07_BRANCH_EDGE';
UPDATE T_30_02_04 SET F_12 = (SELECT F_00 FROM T_30_02_01 WHERE F_01 = 'CS') WHERE F_01 = 'R07_STATION';
UPDATE T_30_02_04 SET F_12 = (SELECT F_00 FROM T_30_02_01 WHERE F_01 = 'DT') WHERE F_01 = 'R07_OUTLET';
INSERT INTO T_30_02_12 (F_01, F_02)
    SELECT p.F_00, f.F_00 FROM T_10_03_09 p CROSS JOIN T_30_02_04 f
    WHERE (f.F_01 = 'R07_STATION' AND p.F_01 IN ('PB', 'COND'))
       OR (f.F_01 = 'R07_OUTLET' AND p.F_01 = 'GPL')
       OR (f.F_01 = 'R07_NO_LOCATION' AND p.F_01 = 'P102_INACTIVE');
-- Temporary P1-04A status classifications; original R07 assignments are restored after admission tests.
INSERT INTO T_30_01_03 (F_01, F_04, F_05) VALUES
    ('IN_SERVICE', 'Synthetic in service', TRUE), ('MAINTENANCE', 'Synthetic maintenance', TRUE);
UPDATE T_30_01_07 SET F_23 = (SELECT F_00 FROM T_30_01_03 WHERE F_01 = 'IN_SERVICE') WHERE F_01 = 'R07_PIPE';
UPDATE T_30_01_07 SET F_23 = (SELECT F_00 FROM T_30_01_03 WHERE F_01 = 'MAINTENANCE') WHERE F_01 = 'R07_BRANCH';
-- Standalone records intentionally have no topology links or location. Together with
-- the seven existing eligible facilities this yields 50 + 2 real HTTP records.
INSERT INTO T_30_02_04 (F_01, F_02, F_09, F_12, F_13, A_01)
    SELECT codes.code, codes.code, f.F_09, f.F_12, f.F_13, 0
    FROM T_30_02_04 f CROSS JOIN (
    SELECT 'P101_STANDALONE_01' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_02' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_03' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_04' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_05' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_06' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_07' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_08' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_09' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_10' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_11' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_12' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_13' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_14' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_15' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_16' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_17' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_18' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_19' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_20' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_21' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_22' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_23' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_24' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_25' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_26' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_27' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_28' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_29' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_30' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_31' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_32' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_33' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_34' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_35' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_36' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_37' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_38' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_39' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_40' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_41' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_42' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_43' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_44' AS code
    UNION ALL
    SELECT 'P101_STANDALONE_45' AS code
    ) codes WHERE f.F_01 = 'P101_SYSTEM_ONLY'
    ORDER BY codes.code;
COMMIT;

-- Pass the actual decimal fixture identities to the live test.
SELECT CONCAT(
    (SELECT F_00 FROM T_30_01_07 WHERE F_01 = 'R07_PIPE'), ',',
    (SELECT F_00 FROM T_30_01_07 WHERE F_01 = 'R07_BRANCH'), ',',
    (SELECT F_00 FROM T_30_02_04 WHERE F_01 = 'R07_STATION'), ',',
    (SELECT F_00 FROM T_30_02_04 WHERE F_01 = 'R07_OUTLET'), ',',
    (SELECT F_00 FROM T_30_02_04 WHERE F_01 = 'R07_NO_LOCATION'), ',',
    (SELECT F_00 FROM T_30_02_04 WHERE F_01 = 'P101_SYSTEM_ONLY'), ',',
    (SELECT F_00 FROM T_10_02_11 WHERE F_01 = 'R02_SMOKE')
);
