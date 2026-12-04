# Monitoring flow

The original Supabase schedule dispatched the Edge worker every minute to find hourly due boards and retry source discovery. Its India watchlist constrained the eligible companies. The rebuilt worker uses APScheduler to dispatch due PostgreSQL configuration rows. A scan can be reconstructed from the source identifier, time, outcome and counters in its monitoring log.
