-- Run after R07 checks in the disposable browser CI database.
START TRANSACTION;
SET @alpha = (SELECT F_00 FROM T_30_01_06 WHERE F_01 = 'R07_ALPHA');
-- Reuse the station's owner, location, type and status for a system-only facility.
INSERT INTO T_30_02_04 (F_01, F_02, F_08, F_09, F_12, F_13)
    SELECT 'P101_SYSTEM_ONLY', 'P101 system-only facility', F_08, F_09, F_12, F_13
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
INSERT INTO T_30_02_01 (F_01, F_04, F_05) VALUES ('CS', 'Compression station', TRUE), ('DT', 'Distribution terminal', TRUE);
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
