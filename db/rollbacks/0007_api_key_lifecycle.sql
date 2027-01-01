-- Dependent authentication and scoped-write functions use these columns.
-- An owner must design and test a coordinated rollback; this file is unsafe alone.
DO $$ BEGIN RAISE EXCEPTION '0007 rollback requires an owner-reviewed coordinated rollback'; END $$;
