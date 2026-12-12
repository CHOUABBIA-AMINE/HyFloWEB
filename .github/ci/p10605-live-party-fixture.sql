-- Synthetic definitions for the disposable browser database only.
START TRANSACTION;
INSERT INTO T_30_03_01 (F_01,F_03,F_04,F_05) VALUES
 ('P10605_TYPE','Industrie test','Test industry',TRUE),
 ('P10605_OLD','Ancien type','Retired type',FALSE);
INSERT INTO T_30_03_02 (F_01,F_03,F_04,F_05) VALUES
 ('P10605_NEW','Nouveau','New record',TRUE),
 ('P10605_CHECK','Vérifié','Reviewed',TRUE);
INSERT INTO T_30_03_03 (F_01,F_03,F_04,F_05) VALUES
 ('P10605_BUY','Acheteur','Test buyer',TRUE);
INSERT INTO T_10_03_01 (F_01,F_03,F_04,F_05) VALUES ('XQP','Pays test','Test country',TRUE);
INSERT INTO T_10_03_04 (F_01,F_04,F_05,F_06) VALUES ('P10605_STATE','Test state',TRUE,LAST_INSERT_ID());
INSERT INTO T_10_03_05 (F_01,F_04,F_05,F_06) VALUES ('P10605_DIST','Test district',TRUE,LAST_INSERT_ID());
INSERT INTO T_10_03_06 (F_01,F_03,F_04,F_05,F_07) VALUES ('P10605_TOWN','Ville test','Test town',TRUE,LAST_INSERT_ID());
COMMIT;
