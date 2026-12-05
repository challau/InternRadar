ALTER TABLE companies
 ADD COLUMN discovery_status text CHECK(discovery_status IN ('verified','unsupported','needs_review')),
 ADD COLUMN discovery_message text,
 ADD COLUMN discovery_at timestamptz;
