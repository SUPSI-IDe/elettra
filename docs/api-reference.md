# API Reference

Updated 11 December 2026

This document catalogs all backend API endpoints consumed by the ELETTRA frontend.

**Important**: The backend is a separate service (not in this repository). This reference is derived from the frontend's API client code and the root-level `API_REFERENCE.md`. The backend's Swagger/OpenAPI documentation at `/docs` remains the authoritative source of truth for request/response schemas.

Public service base URL: `https://elettra.supsi.ch`

[Swagger UI](https://elettra.supsi.ch/docs) · [OpenAPI schema](https://elettra.supsi.ch/openapi.json)

---

## Authentication (`/auth`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/auth/register` | Request verification for a new account |
| POST | `/auth/login` | Authenticate and get JWT token |
| POST | `/auth/logout` | Logout |
| GET | `/auth/me` | Get current user info |
| PUT | `/auth/me` | Update the account name |
| DELETE | `/auth/me` | Delete account |
| PUT | `/auth/me/password` | Update password |
| GET | `/auth/check-email/{email}` | Acknowledge the request without disclosing address availability |

Registration takes `full_name`, `email`, `company_id`, `language` and a
`captcha_token` for action `register`. HTTP 202 with `{"status":"accepted"}`
acknowledges the request. The recipient opens the link within 24 hours and
confirms their name, first company and new password. The new analyst then signs in.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/auth/email-verification/config` | Public registration, resend and confirmation availability |
| POST | `/auth/email-verification/resend` | Conditional receipt for the same address with Turnstile action `email_verification_request` |
| POST | `/auth/email-verification/context` | Read the proved email and suggested name and first agency using the proof in the body |
| POST | `/auth/email-verification/confirm` | Atomically create the account and first workspace with the proof and confirmed password |
| POST | `/auth/email-change/request` | Request a new address with the authenticated account's current password. Four attempts per rolling hour, with the balance in `X-Email-Change-Attempts-Remaining`. An address already in use returns 409 (`email_verification_address_in_use`). |
| POST | `/auth/email-change/context`, `/auth/email-change/confirm` | Review and confirm the replacement address. Sign in again after completion |
| POST | `/auth/invitation/context`, `/auth/invitation/confirm` | Review and complete a scoped administrator's invitation |

### Personal workspaces

`GET /api/v1/workspaces` lists the current account's workspaces and default.
`POST /api/v1/workspaces` takes `agency_id` and returns the owned workspace.
`PUT /api/v1/workspaces/preference/{workspace_id}` saves the default for a future
tab. For operational calls and `GET /api/v1/workspaces/current`, send
`X-Workspace-ID` with the active tab's workspace ID. Account operations and the
global supervisor retain their own scope.

### Login

Login sends `email` and `password`. By default, after three incorrect credential
checks within ten minutes for the normalized email, the next attempt also needs
a fresh `captcha_token` for action `login`. The third failure returns HTTP 401
with `detail: {code: "captcha_required", message, captcha_required: true}`.
Below that threshold, invalid credentials use `code: "invalid_credentials"` and
`captcha_required: false`. Successful login returns the existing JWT response
and clears failures, while request quotas remain active.

| Status | Authentication meaning |
| --- | --- |
| 401 | Incorrect credentials; inspect the login CAPTCHA hint |
| 403 | Required check missing, invalid or expired; inspect `detail.code` |
| 422 | Request validation, including a missing registration token |
| 429 | Request quota exceeded; backend supplies `Retry-After` in seconds |
| 503 | Verification or authentication storage unavailable; refuse the attempt |

CAPTCHA codes are `captcha_required`, `captcha_invalid`,
`captcha_expired_or_duplicate`, and `captcha_unavailable`. Login verification
errors include `captcha_required: true`. See [API error handling](technical/api-integration.md#registration-and-conditional-login)
and [Turnstile setup](technical/turnstile.md). This contract describes the local
feature branch; the public server's OpenAPI reflects its deployed version.

---

## Agency Management (`/api/v1/agency`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/agency/agencies/` | List agencies |
| POST | `/api/v1/agency/agencies/` | Create agency |
| GET | `/api/v1/agency/agencies/{agency_id}` | Get agency details |
| GET | `/api/v1/agency/users/` | List users in agency |
| POST | `/api/v1/agency/users/` | Send a mailbox invitation within the administrator’s assigned company |
| GET | `/api/v1/agency/users/{user_id}` | Get user details |
| PUT | `/api/v1/agency/users/{user_id}` | Update user |

---

## Fleet Management (`/api/v1/user`)

### Bus Models

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/user/bus-models/` | List models |
| POST | `/api/v1/user/bus-models/` | Create model |
| GET | `/api/v1/user/bus-models/{model_id}` | Get model |
| PUT | `/api/v1/user/bus-models/{model_id}` | Update model |
| DELETE | `/api/v1/user/bus-models/{model_id}` | Delete model |

### Buses

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/user/buses/` | List buses |
| POST | `/api/v1/user/buses/` | Create bus |
| GET | `/api/v1/user/buses/{bus_id}` | Get bus |
| PUT | `/api/v1/user/buses/{bus_id}` | Update bus |
| DELETE | `/api/v1/user/buses/{bus_id}` | Delete bus |

### Depots

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/user/depots/` | List depots |
| POST | `/api/v1/user/depots/` | Create depot |
| GET | `/api/v1/user/depots/{depot_id}` | Get depot |
| PUT | `/api/v1/user/depots/{depot_id}` | Update depot |
| DELETE | `/api/v1/user/depots/{depot_id}` | Delete depot |

### Shifts

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/user/shifts/` | List shifts |
| POST | `/api/v1/user/shifts/` | Create shift |
| GET | `/api/v1/user/shifts/{shift_id}` | Get shift |
| PUT | `/api/v1/user/shifts/{shift_id}` | Update shift |
| DELETE | `/api/v1/user/shifts/{shift_id}` | Delete shift |

---

## GTFS Data (`/api/v1/gtfs`)

### Routes

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/gtfs/gtfs-routes/` | List routes |
| POST | `/api/v1/gtfs/gtfs-routes/` | Create route |
| GET | `/api/v1/gtfs/gtfs-routes/{route_id}` | Get route |
| GET | `/api/v1/gtfs/gtfs-routes/by-agency/{agency_id}` | Get routes by agency |
| GET | `/api/v1/gtfs/gtfs-routes/by-stop/{stop_id}` | Get routes by stop |

### Trips

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/gtfs/gtfs-trips/by-route/{route_id}` | Get trips by route |
| GET | `/api/v1/gtfs/gtfs-trips/by-stop/{stop_id}` | Get trips by stop |
| POST | `/api/v1/gtfs/gtfs-trips/` | Create trip |
| PUT | `/api/v1/gtfs/gtfs-trips/{trip_pk}` | Update trip |
| DELETE | `/api/v1/gtfs/gtfs-trips/{trip_pk}` | Delete trip |
| POST | `/api/v1/gtfs/aux-trip` | Create auxiliary trip (deadhead) |

### Stops

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/gtfs/gtfs-stops/` | List stops |
| POST | `/api/v1/gtfs/gtfs-stops/` | Create stop |
| GET | `/api/v1/gtfs/gtfs-stops/{stop_pk}` | Get stop |
| PUT | `/api/v1/gtfs/gtfs-stops/{stop_pk}` | Update stop |
| DELETE | `/api/v1/gtfs/gtfs-stops/{stop_pk}` | Delete stop |
| GET | `/api/v1/gtfs/gtfs-stops/by-trip/{trip_id}` | Get stops by trip |

### Calendar

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/gtfs/gtfs-calendar/by-trip/{trip_id}` | Get calendar by trip |

### Variants & Elevation

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/gtfs/variants/by-route/{route_id}` | Get variants by route |
| GET | `/api/v1/gtfs/variants/{route_id}/{variant_num}` | Get specific variant |
| GET | `/api/v1/gtfs/elevation-profile/by-trip/{trip_id}` | Get elevation profile |
| GET | `/api/v1/gtfs/osrm/driving-distance` | Get driving distance |

---

## Simulation (`/api/v1/simulation`)

### Prediction Runs

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/simulation/prediction-runs/` | Create prediction run(s) |
| GET | `/api/v1/simulation/prediction-runs/` | List prediction runs |
| GET | `/api/v1/simulation/prediction-runs/{run_id}` | Get prediction run |
| DELETE | `/api/v1/simulation/prediction-runs/{run_id}` | Delete prediction run |
| GET | `/api/v1/simulation/prediction-runs/{run_id}/predictions` | Get predictions |

### Optimization Runs

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/simulation/optimization-runs/` | Create optimization run |
| GET | `/api/v1/simulation/optimization-runs/` | List optimization runs (paginated) |
| GET | `/api/v1/simulation/optimization-runs/{run_id}` | Get optimization run details |
| DELETE | `/api/v1/simulation/optimization-runs/{run_id}` | Delete optimization run |

### Trip Statistics & Weather

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/simulation/trip-statistics/` | Compute trip statistics |
| GET | `/api/v1/simulation/pvgis-tmy/` | Get PVGIS weather data |
| GET | `/api/v1/simulation/weather-temperature-clusters/` | Get temperature clusters |
| POST | `/api/v1/simulation/weather-temperature-clusters/` | Create temperature clusters |

---

## Yearly Analysis (`/api/v1/yearly-analysis`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/v1/yearly-analysis/` | Create yearly analysis |
| GET | `/api/v1/yearly-analysis/` | List yearly analyses (paginated) |
| GET | `/api/v1/yearly-analysis/{id}` | Get yearly analysis |
| PATCH | `/api/v1/yearly-analysis/{id}` | Update yearly analysis |
| DELETE | `/api/v1/yearly-analysis/{id}` | Delete yearly analysis |
| GET | `/api/v1/yearly-analysis/{id}/costs` | Get yearly costs |
| GET | `/api/v1/yearly-analysis/{id}/emissions` | Get yearly emissions |

---

## Economic (`/api/v1/economic`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/economic/defaults` | Get economic parameter defaults |
| GET | `/api/v1/economic/comparison` | Compute economic comparison |

---

## Environmental (`/api/v1/environmental`)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/v1/environmental/vehicles` | List LCA vehicles |
| GET | `/api/v1/environmental/vehicles/{id}/impact` | Get vehicle environmental impact |
| GET | `/api/v1/environmental/shifts/{shift_id}/yearly-impact` | Get shift yearly environmental impact |
| GET | `/api/v1/environmental/electricity-mixes` | List electricity mixes |

---

## System

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/` | Root status |
| GET | `/health` | Health check |

---

## Notes

- Protected endpoints require JWT authentication via `Authorization: Bearer <token>`.
  Login, registration and the generic email check are public, with server-side quotas
  and verification as described above. Consult the deployed OpenAPI for each
  endpoint's authentication requirements.
- Paginated endpoints accept `skip` and `limit` query parameters.
- The frontend's API client code in `src/api/` contains the most up-to-date integration details for each endpoint.
