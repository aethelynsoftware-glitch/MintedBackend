-- Un carrito pertenece exactamente a un usuario o a una sesión de invitado.
ALTER TABLE "carts"
  ADD CONSTRAINT "carts_user_or_session_check"
  CHECK (("user_id" IS NULL) <> ("session_id" IS NULL));
