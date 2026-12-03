-- Run once against the existing application database selected by the client.
-- Back up first: adding a STORED column can rebuild the table and block writes.
-- JSON values and revision history are not rewritten by the application.
ALTER TABLE clinical_custom_field_values
  ADD COLUMN value_numeric DOUBLE GENERATED ALWAYS AS (
    CASE WHEN JSON_TYPE(value_json) IN ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')
      THEN CAST(JSON_UNQUOTE(value_json) AS DOUBLE)
      ELSE NULL
    END
  ) STORED AFTER value_json,
  ADD INDEX idx_field_numeric USING BTREE (custom_field_id, value_numeric);
