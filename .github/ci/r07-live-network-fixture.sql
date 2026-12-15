-- Run only in the disposable browser CI database after first-use setup.
START TRANSACTION;
SET @operator = (SELECT F_00 FROM T_10_01_08 WHERE F_01 = 'r02-smoke');
SET @company = (SELECT F_00 FROM T_10_02_11 WHERE F_01 = 'R02_SMOKE');
SET @company_role = (
    SELECT r.F_00
    FROM T_10_01_15 g
    JOIN T_10_01_04 r ON r.F_00 = g.F_09
    WHERE g.F_08 = @operator AND r.F_04 = FALSE AND g.F_03 IS NULL
);
INSERT INTO T_10_01_14 (F_01, F_02) VALUES
    (@company_role, (SELECT F_00 FROM T_10_01_09 WHERE F_01 = 'operating-scope.read')),
    (@company_role, (SELECT F_00 FROM T_10_01_09 WHERE F_01 = 'overview-inventory.read')),
    (@company_role, (SELECT F_00 FROM T_10_01_09 WHERE F_01 = 'network.read'));

INSERT INTO T_30_01_01 (F_01, F_04, F_05) VALUES ('R07_TRANSPORT', 'Synthetic transport', TRUE);
SET @system_type = LAST_INSERT_ID();
INSERT INTO T_30_01_02 (F_01, F_04, F_05) VALUES ('R07_GAS', 'Synthetic gas pipeline', TRUE);
SET @pipeline_type = LAST_INSERT_ID();
INSERT INTO T_30_01_03 (F_01, F_04, F_05) VALUES ('R07_OPERATING', 'Synthetic operating', TRUE);
SET @operating = LAST_INSERT_ID();
INSERT INTO T_30_01_04 (F_01, F_04, F_05) VALUES ('R07_LINK', 'Synthetic link', TRUE);
SET @link_type = LAST_INSERT_ID();
INSERT INTO T_30_01_05 (F_01, F_04, F_05) VALUES ('R07_FORWARD', 'Synthetic forward direction', TRUE);
SET @direction = LAST_INSERT_ID();

INSERT INTO T_30_01_06 (F_01, F_04, F_08, F_09, F_10, A_01)
    VALUES ('R07_ALPHA', 'R07 Alpha', @company, @system_type, @operating, 0);
SET @alpha = LAST_INSERT_ID();
INSERT INTO T_30_01_06 (F_01, F_04, F_08, F_09, F_10, A_01)
    VALUES ('R07_BETA', 'R07 Beta', @company, @system_type, @operating, 0);
-- R05.01: explicit business classifications for the existing positive inventory checks.
INSERT INTO T_30_02_14 (F_01, F_03, F_04, F_05) VALUES ('TRANSPORT', 'Transport', 'Transport', TRUE);
SET @transport_category = LAST_INSERT_ID();
INSERT INTO T_30_02_14 (F_01, F_03, F_04, F_05) VALUES ('TRANSFORMATION', 'Transformation', 'Transformation', TRUE);
SET @terminal_category = LAST_INSERT_ID();
INSERT INTO T_30_02_01 (F_01, F_04, F_05, F_06, F_08, F_09, A_01)
    VALUES ('STATION', 'Station', TRUE, TRUE, @transport_category, FALSE, 0);
SET @station_type = LAST_INSERT_ID();
-- R05.02: one positive PS KPI record, separate from the legacy GIS STATION.
INSERT INTO T_30_02_01 (F_01, F_04, F_05, F_06, F_08, F_09, A_01)
    VALUES ('PS', 'Synthetic pumping station', TRUE, TRUE, @transport_category, FALSE, 0);
SET @ps_type = LAST_INSERT_ID();
INSERT INTO T_30_02_01 (F_01, F_04, F_05, F_06, F_08, F_09, A_01)
    VALUES ('TERMINAL', 'Terminal', TRUE, FALSE, @terminal_category, TRUE, 0);
SET @terminal_type = LAST_INSERT_ID();
INSERT INTO T_30_02_03 (F_01, F_04, F_05) VALUES ('R07_IN_SERVICE', 'Synthetic in service', TRUE);
SET @asset_status = LAST_INSERT_ID();

INSERT INTO T_10_03_07 (F_03, F_04, F_05) VALUES ('R07 station point', 34.015, 2.025);
SET @station_location = LAST_INSERT_ID();
INSERT INTO T_10_03_07 (F_03, F_04, F_05) VALUES ('R07 outlet point', 34.05, 2.077);
SET @outlet_location = LAST_INSERT_ID();
INSERT INTO T_30_02_04 (F_01, F_02, F_08, F_09, F_12, F_13, A_01)
    VALUES ('R07_STATION', 'R07 station', @station_location, @company, @station_type, @asset_status, 0);
SET @station = LAST_INSERT_ID();
INSERT INTO T_30_02_04 (F_01, F_02, F_08, F_09, F_12, F_13, A_01)
    VALUES ('R07_OUTLET', 'R07 outlet', @outlet_location, @company, @terminal_type, @asset_status, 0);
SET @outlet = LAST_INSERT_ID();
INSERT INTO T_30_02_04 (F_01, F_02, F_09, F_12, F_13, A_01)
    VALUES ('R07_NO_LOCATION', 'R07 terminal without location', @company, @terminal_type, @asset_status, 0);
SET @unlocated = LAST_INSERT_ID();
INSERT INTO T_30_02_04 (F_01, F_02, F_09, F_12, F_13, A_01)
    VALUES ('R0502_PS', 'Synthetic unlocated pumping station', @company, @ps_type, @asset_status, 0);
SET @ps = LAST_INSERT_ID();

INSERT INTO T_30_01_07 (F_01, F_02, F_03, F_05, F_18, F_19, F_20, F_21, F_22, F_23)
    VALUES ('R07_PIPE', 'R07 pipeline', 'DN500', 10, @company, @station, @outlet, @alpha, @pipeline_type, @operating);
SET @pipeline = LAST_INSERT_ID();
INSERT INTO T_30_01_08 (F_01, F_02, F_03, F_04, F_05, F_07, F_08, F_20, F_21)
    VALUES ('R07_ROUTE_WEST', 'R07 west segment', 500, 10, 4, 0, 4, @pipeline, @operating);
SET @route_west = LAST_INSERT_ID();
INSERT INTO T_30_01_08 (F_01, F_02, F_03, F_04, F_05, F_07, F_08, F_20, F_21)
    VALUES ('R07_ROUTE_GAP', 'R07 unsurveyed segment', 500, 10, 2, 4, 6, @pipeline, @operating);
INSERT INTO T_30_01_08 (F_01, F_02, F_03, F_04, F_05, F_07, F_08, F_20, F_21)
    VALUES ('R07_ROUTE_EAST', 'R07 east segment', 500, 10, 4, 6, 10, @pipeline, @operating);
SET @route_east = LAST_INSERT_ID();
INSERT INTO T_30_01_09 (F_01, F_02, F_03, F_04, F_05, F_06) VALUES
    (2, 34.0125, 2.025, NULL, 4, @route_west),
    (1, 34, 2, 150, 0, @route_west),
    (1, 34.02, 2.055, 160, 6, @route_east),
    (2, 34.03, 2.085, 162, 10, @route_east);
INSERT INTO T_30_01_13 (F_01, F_02) VALUES (@station, @alpha), (@outlet, @alpha), (@unlocated, @alpha), (@ps, @alpha);
INSERT INTO T_30_01_10 (F_01, F_02, F_03) VALUES ('R07_FROM', 'R07 station node', @station);
SET @origin = LAST_INSERT_ID();
INSERT INTO T_30_01_10 (F_01, F_02, F_03) VALUES ('R07_TO', 'R07 outlet node', @outlet);
SET @destination = LAST_INSERT_ID();
INSERT INTO T_30_01_11 (F_01, F_02, F_03, F_04, F_06, F_07)
    VALUES ('R07_EDGE', @alpha, @origin, @destination, @link_type, @direction);

-- The Network API reads this publication reference. The fixture supplies its retained membership metadata.
SET @members = CONCAT('PIPELINE_SYSTEM:', @alpha, CHAR(10));
INSERT INTO T_10_00_01 (F_01, F_02, F_03, F_04, F_05)
    VALUES ('r07-ci/topology.txt', 'topology.txt', 'text/plain', OCTET_LENGTH(@members), UTC_TIMESTAMP());
SET @snapshot = LAST_INSERT_ID();
INSERT INTO T_30_01_14 (F_01, F_02, F_03, F_04, F_05, F_06, F_07)
    VALUES (2, SHA2(@members, 256), UTC_TIMESTAMP(), @snapshot, 1, @operator, @alpha);
-- Add a second eligible route for system-map and elevation drill-down.
INSERT INTO T_30_01_07 (F_01, F_02, F_03, F_05, F_18, F_19, F_20, F_21, F_22, F_23)
    VALUES ('R07_BRANCH', 'R07 branch pipeline', 'DN500', 7, @company, @station, @outlet, @alpha, @pipeline_type, @operating);
SET @branch = LAST_INSERT_ID();
INSERT INTO T_30_01_08 (F_01, F_02, F_03, F_04, F_05, F_07, F_08, F_20, F_21)
    VALUES ('R07_ROUTE_BRANCH', 'R07 branch segment', 500, 10, 7, 0, 7, @branch, @operating);
SET @branch_segment = LAST_INSERT_ID();
INSERT INTO T_30_01_09 (F_01, F_02, F_03, F_04, F_05, F_06) VALUES
    (1, 34.06, 2.015, 170, 0, @branch_segment),
    (2, 34.09, 2.075, 185, 7, @branch_segment);
INSERT INTO T_30_01_10 (F_01, F_02, F_03) VALUES ('R07_UNLOCATED_NODE', 'R07 unlocated node', @unlocated);
SET @branch_node = LAST_INSERT_ID();
INSERT INTO T_30_01_11 (F_01, F_02, F_03, F_04, F_05, F_06, F_07) VALUES
    ('R07_MAIN_EDGE', @alpha, @origin, @destination, @route_west, @link_type, @direction),
    ('R07_BRANCH_EDGE', @alpha, @origin, @branch_node, @branch_segment, @link_type, @direction);
COMMIT;
