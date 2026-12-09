-- Run after R07 checks in the disposable browser CI database.
START TRANSACTION;
SET @alpha = (SELECT F_00 FROM T_30_01_06 WHERE F_01 = 'R07_ALPHA');
-- Reuse the station's owner, location, type and status for a system-only facility.
INSERT INTO T_30_02_04 (F_01, F_02, F_08, F_09, F_12, F_13)
    SELECT 'P101_SYSTEM_ONLY', 'P101 system-only facility', F_08, F_09, F_12, F_13
    FROM T_30_02_04 WHERE F_01 = 'R07_STATION';
SET @system_only = LAST_INSERT_ID();
INSERT INTO T_30_01_13 (F_01, F_02) VALUES (@system_only, @alpha);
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
