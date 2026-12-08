export const logMessage = (
  message: string,
  payload: unknown,
  routingKey?: string,
): void => {
  console.log('----------------------------------- \n');
  if (routingKey) {
    console.log(`Routing key: ${routingKey}`);
  }
  console.log(message, JSON.stringify(payload, null, 2));
  console.log('\n');
};
