DO $$
BEGIN
EXECUTE 'CREATE TABLE IF NOT EXISTS campuses (
  id text PRIMARY KEY,
  seq int,
  region text,
  area text,
  name text NOT NULL,
  fiscal_year text,
  leader text,
  grp text,
  status text DEFAULT ''未巡查'',
  inspector text,
  inspect_date date,
  address text,
  updated_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now()
)';
EXECUTE 'CREATE TABLE IF NOT EXISTS hazards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id text NOT NULL,
  campus_name text,
  region text,
  area text,
  category text,
  checkpoint text,
  description text,
  images jsonb DEFAULT ''[]''::jsonb,
  suggestion text DEFAULT ''无'',
  inspector text,
  inspect_date date,
  track_status text,
  report_date date,
  finish_date date,
  cost numeric(10,2),
  remark text,
  updated_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now()
)';
EXECUTE 'CREATE TABLE IF NOT EXISTS idle_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id text NOT NULL,
  campus_name text,
  has_item boolean DEFAULT false,
  item_name text,
  model text,
  qty int,
  inspector text,
  inspect_date date,
  updated_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now()
)';
EXECUTE 'CREATE TABLE IF NOT EXISTS repairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id text NOT NULL,
  campus_name text,
  location text,
  content text,
  qty int,
  before_images jsonb DEFAULT ''[]''::jsonb,
  after_images jsonb DEFAULT ''[]''::jsonb,
  inspector text,
  repair_date date,
  updated_at timestamptz DEFAULT now(),
  created_at timestamptz DEFAULT now()
)';
EXECUTE 'CREATE TABLE IF NOT EXISTS urges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id text NOT NULL,
  campus_name text,
  leader text,
  pending_count int,
  method text,
  note text,
  urgier text,
  created_at timestamptz DEFAULT now()
)';
EXECUTE 'CREATE INDEX IF NOT EXISTS idx_hazards_campus ON hazards(campus_id)';
EXECUTE 'CREATE INDEX IF NOT EXISTS idx_idle_campus ON idle_items(campus_id)';
EXECUTE 'CREATE INDEX IF NOT EXISTS idx_repairs_campus ON repairs(campus_id)';
EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON campuses, hazards, idle_items, repairs, urges TO authenticated';
EXECUTE 'GRANT SELECT ON campuses, hazards, idle_items, repairs, urges TO anon';
EXECUTE 'ALTER TABLE campuses ENABLE ROW LEVEL SECURITY';
EXECUTE 'ALTER TABLE hazards ENABLE ROW LEVEL SECURITY';
EXECUTE 'ALTER TABLE idle_items ENABLE ROW LEVEL SECURITY';
EXECUTE 'ALTER TABLE repairs ENABLE ROW LEVEL SECURITY';
EXECUTE 'ALTER TABLE urges ENABLE ROW LEVEL SECURITY';
EXECUTE 'DROP POLICY IF EXISTS p_all ON campuses';
EXECUTE 'CREATE POLICY p_all ON campuses FOR ALL TO authenticated USING (true) WITH CHECK (true)';
EXECUTE 'DROP POLICY IF EXISTS p_read_anon ON campuses';
EXECUTE 'CREATE POLICY p_read_anon ON campuses FOR SELECT TO anon USING (true)';
EXECUTE 'DROP POLICY IF EXISTS p_all ON hazards';
EXECUTE 'CREATE POLICY p_all ON hazards FOR ALL TO authenticated USING (true) WITH CHECK (true)';
EXECUTE 'DROP POLICY IF EXISTS p_read_anon ON hazards';
EXECUTE 'CREATE POLICY p_read_anon ON hazards FOR SELECT TO anon USING (true)';
EXECUTE 'DROP POLICY IF EXISTS p_all ON idle_items';
EXECUTE 'CREATE POLICY p_all ON idle_items FOR ALL TO authenticated USING (true) WITH CHECK (true)';
EXECUTE 'DROP POLICY IF EXISTS p_read_anon ON idle_items';
EXECUTE 'CREATE POLICY p_read_anon ON idle_items FOR SELECT TO anon USING (true)';
EXECUTE 'DROP POLICY IF EXISTS p_all ON repairs';
EXECUTE 'CREATE POLICY p_all ON repairs FOR ALL TO authenticated USING (true) WITH CHECK (true)';
EXECUTE 'DROP POLICY IF EXISTS p_read_anon ON repairs';
EXECUTE 'CREATE POLICY p_read_anon ON repairs FOR SELECT TO anon USING (true)';
EXECUTE 'DROP POLICY IF EXISTS p_all ON urges';
EXECUTE 'CREATE POLICY p_all ON urges FOR ALL TO authenticated USING (true) WITH CHECK (true)';
EXECUTE 'DROP POLICY IF EXISTS p_read_anon ON urges';
EXECUTE 'CREATE POLICY p_read_anon ON urges FOR SELECT TO anon USING (true)';
END $$;
