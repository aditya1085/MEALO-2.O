// Deterministic Finite State Machine governing all MEALO order status transitions and cancellation guards.

export type EngineOrderStatus =
  | 'pending_payment'
  | 'received'
  | 'preparing'
  | 'ready'
  | 'collected'
  | 'cancelled';

export type EngineActorRole = 'student' | 'staff' | 'admin' | 'waste_collector' | 'staff_unverified';

const ALLOWED_TRANSITIONS: Record<EngineOrderStatus, ReadonlyArray<EngineOrderStatus>> = {
  pending_payment: ['received', 'cancelled'],
  received: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['collected', 'cancelled'],
  collected: [],
  cancelled: [],
};

const NEXT_FORWARD_STATUS: Partial<Record<EngineOrderStatus, EngineOrderStatus>> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'collected',
};

const TERMINAL_STATUSES = new Set<EngineOrderStatus>(['collected', 'cancelled']);

export class OrderStateMachineError extends Error {
  readonly code:
    | 'invalid_state_transition'
    | 'payment_required_before_kitchen'
    | 'forbidden_transition_for_role'
    | 'terminal_order_state';
  readonly httpStatus: number;

  constructor(
    code:
      | 'invalid_state_transition'
      | 'payment_required_before_kitchen'
      | 'forbidden_transition_for_role'
      | 'terminal_order_state',
    message: string,
    httpStatus = 409
  ) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function isTerminalOrderStatus(status: EngineOrderStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function getNextForwardOrderStatus(current: EngineOrderStatus): EngineOrderStatus | null {
  return NEXT_FORWARD_STATUS[current] ?? null;
}

export function canTransitionOrderStatus(from: EngineOrderStatus, to: EngineOrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertValidOrderTransition(params: {
  from: EngineOrderStatus;
  to: EngineOrderStatus;
  actorRole: EngineActorRole;
  isOwner: boolean;
  paymentStatus: 'pending' | 'paid';
}): void {
  const { from, to, actorRole, isOwner, paymentStatus } = params;

  if (isTerminalOrderStatus(from)) {
    throw new OrderStateMachineError(
      'terminal_order_state',
      `Order is already in terminal state '${from}' and cannot move to '${to}'.`,
      409
    );
  }

  if (!canTransitionOrderStatus(from, to)) {
    throw new OrderStateMachineError(
      'invalid_state_transition',
      `Invalid transition from '${from}' to '${to}'.`,
      409
    );
  }

  if (from === 'pending_payment' && to === 'received' && paymentStatus !== 'paid') {
    throw new OrderStateMachineError(
      'payment_required_before_kitchen',
      'Payment must be verified before entering the kitchen queue.',
      409
    );
  }

  if (to === 'preparing' || to === 'ready' || to === 'collected') {
    if (actorRole !== 'staff' && actorRole !== 'admin') {
      throw new OrderStateMachineError(
        'forbidden_transition_for_role',
        'Only verified staff or admin can advance kitchen fulfillment status.',
        403
      );
    }
    return;
  }

  if (to === 'cancelled') {
    if (actorRole === 'staff' || actorRole === 'admin') {
      return;
    }
    if (actorRole === 'student' && isOwner && (from === 'pending_payment' || from === 'received')) {
      return;
    }
    throw new OrderStateMachineError(
      'forbidden_transition_for_role',
      'You are not permitted to cancel an order in this stage.',
      403
    );
  }
}
