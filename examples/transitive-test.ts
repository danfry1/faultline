import { defineErrors, throws } from 'faultline';

const UserErrors = defineErrors('User', {
  NotFound: {
    status: 404,
    message: (data: { userId: string }) => `User ${data.userId} not found`,
  },
});

const PaymentErrors = defineErrors('Payment', {
  Declined: {
    status: 402,
    message: (data: { reason: string }) => `Payment declined: ${data.reason}`,
  },
});

const chargeCard = throws([PaymentErrors.Declined, UserErrors.NotFound], async (id: string) => {
  if (id === 'broke') throw PaymentErrors.Declined({ reason: 'insufficient funds' });
  if (id === 'missing') throw UserErrors.NotFound({ userId: id });
  return true;
});

const getUser = throws(UserErrors.NotFound, async (id: string) => {
  await chargeCard(id);
  if (id === 'missing') throw UserErrors.NotFound({ userId: id });
  return { id, name: 'Alice' };
});
