-- Only for the isolated P1-05 Chromium run against the disposable MySQL schema.
START TRANSACTION;
SET @company = (SELECT F_00 FROM T_10_02_11 WHERE F_01='R02_SMOKE');
SET @reader_source = (SELECT g.F_09 FROM T_10_01_15 g JOIN T_10_01_08 u ON u.F_00=g.F_08
    WHERE u.F_01='r02-smoke' AND g.F_06=@company AND g.F_05='GLOBAL' AND g.F_03 IS NULL);
SET @system = (SELECT F_00 FROM T_30_01_06 WHERE F_01='R07_ALPHA');
SET @pipeline = (SELECT F_00 FROM T_30_01_07 WHERE F_01='R07_PIPE');
SET @branch = (SELECT F_00 FROM T_30_01_07 WHERE F_01='R07_BRANCH');
SET @station = (SELECT F_00 FROM T_30_02_04 WHERE F_01='R07_STATION');
UPDATE T_30_01_08 SET F_18=@station, F_06=0 WHERE F_20=@pipeline AND F_01='R07_ROUTE_WEST';
-- W4B: reuse the recorded, active synthetic P104D locality; never infer it from a point name.
UPDATE T_10_03_07 SET F_07=(SELECT F_00 FROM T_10_03_06 WHERE F_01='P104D_CITY')
    WHERE F_00=(SELECT F_08 FROM T_30_02_04 WHERE F_00=@station);
-- Future lifecycle dates keep this synthetic pipeline current; zero is a recorded limit.
UPDATE T_30_01_07 SET F_07=70,F_08=0,F_09=60,F_10=NULL,F_11=65,F_12=45,
    F_13='2000-01-01',F_14='2000-02-01',F_15='2099-01-01',F_16='2099-12-31'
    WHERE F_00=@pipeline;
SET @asset_status = (SELECT F_13 FROM T_30_02_04 WHERE F_00=@station);
SET @facility_type = (SELECT F_12 FROM T_30_02_04 WHERE F_00=@station);
SET @revision = (SELECT F_00 FROM T_30_01_14 WHERE F_07=@system AND F_01=2 AND F_03 IS NOT NULL);
SET @raised = GREATEST(UTC_TIMESTAMP(6), (SELECT F_03 FROM T_30_01_14 WHERE F_00=@revision));

INSERT INTO T_30_02_04 (F_01,F_02,F_04,F_09,F_12,F_13,F_14, A_01)
VALUES ('P105_CHILD','P1-05 test child',UTC_DATE(),@company,@facility_type,@asset_status,@station, 0);
INSERT INTO T_30_03_01 (F_01,F_04,F_05) VALUES ('P105_PARTY_TYPE','Manufacturer',TRUE);
SET @party_type = LAST_INSERT_ID();
INSERT INTO T_30_03_02 (F_01,F_04,F_05) VALUES ('P105_PARTY_STATUS','Active',TRUE);
SET @party_status = LAST_INSERT_ID();
INSERT INTO T_30_03_04 (F_01,F_02,F_07,F_08,F_09)
VALUES ('P105_MANUFACTURER','Synthetic pump manufacturer',@company,@party_type,@party_status);
SET @manufacturer = LAST_INSERT_ID();
INSERT INTO T_30_02_02 (F_01,F_03,F_04,F_05) VALUES ('P105_PUMP','Pompe','Pump',TRUE);
SET @equipment_type = LAST_INSERT_ID();
INSERT INTO T_30_02_06 (F_01,F_02,F_03,F_05,F_06)
VALUES ('P105_MODEL','P1-05 pump model','MODEL-105',@manufacturer,@equipment_type);
SET @model = LAST_INSERT_ID();
INSERT INTO T_30_02_05 (F_01,F_02,F_08,F_09,F_10,A_01)
VALUES ('P105_PUMP_CURRENT','P1-05 installed pump',@company,@model,@asset_status,0);
INSERT INTO T_30_02_07 (F_01,F_07,F_08) VALUES (UTC_DATE(),LAST_INSERT_ID(),@station);
INSERT INTO T_30_02_05 (F_01,F_02,F_08,F_09,F_10,A_01)
VALUES ('P105_PUMP_REMOVED','P1-05 removed pump',@company,@model,@asset_status,0);
INSERT INTO T_30_02_07 (F_01,F_03,F_07,F_08)
VALUES (UTC_DATE() - INTERVAL 3 DAY,UTC_DATE() - INTERVAL 1 DAY,LAST_INSERT_ID(),@station);

INSERT INTO T_50_01_01 (F_01,F_02,F_04,F_05,F_08) VALUES ('TYPE','P105_PROCESS','Procédé','Process',TRUE);
SET @alarm_type = LAST_INSERT_ID();
INSERT INTO T_50_01_01 (F_01,F_02,F_04,F_05,F_08) VALUES ('SEVERITY','P105_SERIOUS','Grave','Serious',TRUE);
SET @severity = LAST_INSERT_ID();
INSERT INTO T_50_01_01 (F_01,F_02,F_04,F_05,F_08) VALUES ('STATUS','P105_RAISED','Levée','Raised',TRUE);
SET @alarm_status = LAST_INSERT_ID();
INSERT INTO T_50_01_02 (F_01,F_02,F_04,F_05,F_06,F_07,F_08,F_09,F_10,F_12,F_13,F_14,F_15,F_16)
VALUES ('P105_PIPE_ALARM','Recorded pipeline alarm','MONITORING','p105-pipeline',@raised,@raised,'p105-pipeline',
    @company,1,@revision,'PIPELINE',@pipeline,@alarm_type,@severity);
INSERT INTO T_50_01_03 (F_01,F_02,F_03,F_06,F_07) VALUES (1,'RAISED',@raised,@alarm_status,LAST_INSERT_ID());
INSERT INTO T_50_01_02 (F_01,F_02,F_04,F_05,F_06,F_07,F_08,F_09,F_10,F_12,F_13,F_14,F_15,F_16)
VALUES ('P105_FACILITY_ALARM','Recorded facility alarm','MONITORING','p105-facility',@raised,@raised,'p105-facility',
    @company,1,@revision,'FACILITY',@station,@alarm_type,@severity);
COMMIT;
SELECT CONCAT_WS(',',@company,@reader_source,@pipeline,@branch,@station);
