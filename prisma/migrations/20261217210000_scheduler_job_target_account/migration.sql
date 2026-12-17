-- The provider account a job was scheduled for. A job publishes only while the
-- same account is connected, so a reconnect to another account cannot redirect
-- posts that were already scheduled. Existing jobs keep NULL and are not bound.
ALTER TABLE "SchedulerJob" ADD COLUMN "targetAccountId" TEXT;
