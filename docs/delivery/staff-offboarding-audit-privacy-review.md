# General account activity privacy

The Operator account-activity view reports an employment-end suspension as a
site access change. It does not disclose the HR reason through the event type.
The original offboarding event, profile reference and decision remain in the
protected audit record. The HR-authorised offboarding queue remains separately
controlled by the current HR read grant.

This is a supplemental local candidate on the offboarding review. It introduces
no migration or new permissions. The PostgreSQL/API regression checks the
general activity response and the original persisted audit event.
