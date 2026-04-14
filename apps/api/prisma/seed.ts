import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const user1 = await prisma.user.upsert({
    where: { phoneNumber: "+231770000001" },
    update: {},
    create: {
      phoneNumber: "+231770000001",
      displayName: "Massa Johnson",
      preferredCurrency: "USD",
      mobileMoneyProvider: "orange",
      orangeMoneyNumber: "+231770000001",
    },
  });

  const user2 = await prisma.user.upsert({
    where: { phoneNumber: "+231770000002" },
    update: {},
    create: {
      phoneNumber: "+231770000002",
      displayName: "Fatu Kamara",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "lonestar",
      lonestarNumber: "+231770000002",
    },
  });

  const group = await prisma.susuGroup.create({
    data: {
      name: "Market Women Circle",
      adminId: user1.id,
      contributionAmount: 25.0,
      currency: "USD",
      frequency: "monthly",
      maxMembers: 10,
      status: "forming",
    },
  });

  await prisma.groupMember.createMany({
    data: [
      {
        groupId: group.id,
        userId: user1.id,
        payoutPosition: 1,
      },
      {
        groupId: group.id,
        userId: user2.id,
        payoutPosition: 2,
      },
    ],
  });

  await prisma.exchangeRate.create({
    data: {
      usdToLrd: 194.5,
    },
  });

  console.log("Seed complete:", { user1: user1.id, user2: user2.id, group: group.id });
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e);
    prisma.$disconnect();
    process.exit(1);
  });
