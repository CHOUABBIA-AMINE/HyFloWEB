-- Synthetic reference data and historical placements for the final isolated browser journey.
START TRANSACTION;
SET @company = (SELECT F_00 FROM T_10_02_11 WHERE F_01='R02_SMOKE');
-- First-use setup creates this company today. A prior assignment must start within its validity.
SET @fixture_start = UTC_DATE() - INTERVAL 10 DAY;
UPDATE T_10_02_11
SET F_05 = @fixture_start
WHERE F_00 = @company AND F_01 = 'R02_SMOKE' AND F_05 > @fixture_start;
INSERT INTO T_10_02_01 (F_01,F_02,F_03,F_04,F_08)
SELECT 'DIVISION','قسم','Division','Division',TRUE
WHERE NOT EXISTS (SELECT 1 FROM T_10_02_01 WHERE F_01='DIVISION');
INSERT INTO T_10_02_02 (F_01,F_02,F_03,F_04) VALUES ('P106_PERMANENT','دائم','Permanent','Permanent');
SET @employee_type = LAST_INSERT_ID();
INSERT INTO T_10_02_03 (F_01,F_02,F_03,F_04)
SELECT 'ACTIVE','نشط','Actif','Active' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_03 WHERE F_01='ACTIVE');
INSERT INTO T_10_02_03 (F_01,F_02,F_03,F_04)
SELECT 'TERMINATED','منتهي','Terminé','Terminated' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_03 WHERE F_01='TERMINATED');
SET @employee_active = (SELECT F_00 FROM T_10_02_03 WHERE F_01='ACTIVE');
INSERT INTO T_10_02_04 (F_01,F_02,F_03,F_04) VALUES ('P106_ENGINEER','مهندس','Ingénieur','Engineer');
SET @level = LAST_INSERT_ID();
INSERT INTO T_10_02_05 (F_01,F_02,F_03,F_04)
SELECT 'ACTIVE','نشط','Actif','Active' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_05 WHERE F_01='ACTIVE');
INSERT INTO T_10_02_05 (F_01,F_02,F_03,F_04)
SELECT 'INACTIVE','غير نشط','Inactif','Inactive' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_05 WHERE F_01='INACTIVE');
SET @position_active = (SELECT F_00 FROM T_10_02_05 WHERE F_01='ACTIVE');
INSERT INTO T_10_02_07 (F_01,F_02,F_03,F_04) VALUES ('P106_PRIMARY','أساسي','Principale','Primary');
SET @assignment_type = LAST_INSERT_ID();
INSERT INTO T_10_02_08 (F_01,F_02,F_03,F_04)
SELECT 'ACTIVE','نشط','Actif','Active' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_08 WHERE F_01='ACTIVE');
INSERT INTO T_10_02_08 (F_01,F_02,F_03,F_04)
SELECT 'ENDED','منتهي','Terminée','Ended' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_08 WHERE F_01='ENDED');
SET @assignment_active = (SELECT F_00 FROM T_10_02_08 WHERE F_01='ACTIVE');

INSERT INTO T_10_02_10 (F_01,F_04,F_08,F_09)
VALUES ('P106_PRIOR','Prior position',@level,@position_active);
SET @prior_position = LAST_INSERT_ID();
INSERT INTO T_10_02_10 (F_01,F_04,F_08,F_09)
VALUES ('P106_VACANT','Vacant position',@level,@position_active);
INSERT INTO T_10_02_09 (F_01,F_04,F_05,F_06,F_19,F_20)
VALUES ('P106-TRANSFER','Transfer','Fixture',@fixture_start,@employee_type,@employee_active),
       ('P106-TERMINATE','Termination','Fixture',@fixture_start,@employee_type,@employee_active);
INSERT INTO T_10_02_12 (F_01,F_03,F_04,F_05,F_06,F_07,A_01)
SELECT @fixture_start, @company, @prior_position,
       F_00,@assignment_type,@assignment_active,0
FROM T_10_02_09 WHERE F_01 IN ('P106-TRANSFER','P106-TERMINATE');
-- Independent birth/residence and nationality options. Leave downstream Party codes untouched.
INSERT INTO T_10_02_01 (F_01,F_04,F_08) VALUES ('W6_TEAM','Field team',TRUE);
INSERT INTO T_10_02_06 (F_01,F_04)
SELECT 'INACTIVE','Inactive' WHERE NOT EXISTS (SELECT 1 FROM T_10_02_06 WHERE F_01='INACTIVE');
INSERT INTO T_10_03_01 (F_01,F_04,F_05) VALUES ('XWE','Sample country',TRUE);
INSERT INTO T_10_03_04 (F_01,F_04,F_05,F_06) VALUES ('W6_STATE','Sample state',TRUE,LAST_INSERT_ID());
INSERT INTO T_10_03_05 (F_01,F_04,F_05,F_06) VALUES ('W6_DIST','Sample district',TRUE,LAST_INSERT_ID());
INSERT INTO T_10_03_06 (F_01,F_03,F_04,F_05,F_07) VALUES ('W6_TOWN','Ville exemple','Sample town',TRUE,LAST_INSERT_ID());
INSERT INTO T_10_03_01 (F_01,F_04,F_05) VALUES ('XWF','Second country',TRUE);
COMMIT;
