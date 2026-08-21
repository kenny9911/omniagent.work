import { seedDemoData } from "@/lib/db/seed";

seedDemoData()
  .then((ids) => {
    process.stdout.write(`Seeded OmniAgent demo workspace (${ids.project}).\n`);
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
