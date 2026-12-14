# API Reference

Public service base URL: `https://elettra.supsi.ch`

[Swagger UI](https://elettra.supsi.ch/docs) · [OpenAPI schema](https://elettra.supsi.ch/openapi.json)

## Authentication (`/auth`)
*   `POST /auth/register`: Request an email link to complete registration. Returns a conditional HTTP 202 receipt.
*   `POST /auth/login`: Authenticate and get a JWT token; requires `captcha_token` for action `login` after repeated incorrect credentials.
*   `POST /auth/logout`: Logout.
*   `GET /auth/me`: Get current user info.
*   `PUT /auth/me`: Update the account name.
*   `DELETE /auth/me`: Delete account.
*   `PUT /auth/me/password`: Update password.
*   `GET /auth/check-email/{email}`: Acknowledge the request without disclosing address availability.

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

The default login threshold is three incorrect credentials in ten minutes for
the normalized email. Authentication errors use structured detail, including
`code`, `message`, and the login `captcha_required` hint. CAPTCHA does not remove
the independent request quotas. See the [authentication contract](docs/api-reference.md#authentication-auth)
and [Turnstile integration](docs/technical/turnstile.md). These describe the
local feature branch; public service documentation reflects its deployed version.

## Agency Management (`/api/v1/agency`)
*   `GET /api/v1/agency/agencies/`: List agencies.
*   `POST /api/v1/agency/agencies/`: Create agency.
*   `GET /api/v1/agency/agencies/{agency_id}`: Get agency details.
*   `GET /api/v1/agency/users/`: List users in agency.
*   `POST /api/v1/agency/users/`: Send a mailbox invitation within the administrator’s assigned company.
*   `GET /api/v1/agency/users/{user_id}`: Get user details.
*   `PUT /api/v1/agency/users/{user_id}`: Update user.

## Fleet Management (`/api/v1/user`)
### Bus Models
*   `GET /api/v1/user/bus-models/`: List models.
*   `POST /api/v1/user/bus-models/`: Create model.
*   `GET /api/v1/user/bus-models/{model_id}`: Get model.
*   `PUT /api/v1/user/bus-models/{model_id}`: Update model.
*   `DELETE /api/v1/user/bus-models/{model_id}`: Delete model.

### Buses
*   `GET /api/v1/user/buses/`: List buses.
*   `POST /api/v1/user/buses/`: Create bus.
*   `GET /api/v1/user/buses/{bus_id}`: Get bus.
*   `PUT /api/v1/user/buses/{bus_id}`: Update bus.
*   `DELETE /api/v1/user/buses/{bus_id}`: Delete bus.

### Depots
*   `GET /api/v1/user/depots/`: List depots.
*   `POST /api/v1/user/depots/`: Create depot.
*   `GET /api/v1/user/depots/{depot_id}`: Get depot.
*   `PUT /api/v1/user/depots/{depot_id}`: Update depot.
*   `DELETE /api/v1/user/depots/{depot_id}`: Delete depot.

### Shifts
*   `GET /api/v1/user/shifts/`: List shifts.
*   `POST /api/v1/user/shifts/`: Create shift.
*   `GET /api/v1/user/shifts/{shift_id}`: Get shift.
*   `PUT /api/v1/user/shifts/{shift_id}`: Update shift.
*   `DELETE /api/v1/user/shifts/{shift_id}`: Delete shift.

## GTFS Data (`/api/v1/gtfs`)
### Routes
*   `GET /api/v1/gtfs/gtfs-routes/`: List routes.
*   `POST /api/v1/gtfs/gtfs-routes/`: Create route.
*   `GET /api/v1/gtfs/gtfs-routes/{route_id}`: Get route.
*   `GET /api/v1/gtfs/gtfs-routes/by-agency/{agency_id}`: Get routes by agency.
*   `GET /api/v1/gtfs/gtfs-routes/by-stop/{stop_id}`: Get routes by stop.

### Trips
*   `GET /api/v1/gtfs/gtfs-trips/by-route/{route_id}`: Get trips by route.
*   `GET /api/v1/gtfs/gtfs-trips/by-stop/{stop_id}`: Get trips by stop.
*   `POST /api/v1/gtfs/gtfs-trips/`: Create trip.
*   `PUT /api/v1/gtfs/gtfs-trips/{trip_pk}`: Update trip.
*   `DELETE /api/v1/gtfs/gtfs-trips/{trip_pk}`: Delete trip.
*   `POST /api/v1/gtfs/aux-trip`: Create auxiliary trip (deadhead).

### Stops
*   `GET /api/v1/gtfs/gtfs-stops/`: List stops.
*   `POST /api/v1/gtfs/gtfs-stops/`: Create stop.
*   `GET /api/v1/gtfs/gtfs-stops/{stop_pk}`: Get stop.
*   `PUT /api/v1/gtfs/gtfs-stops/{stop_pk}`: Update stop.
*   `DELETE /api/v1/gtfs/gtfs-stops/{stop_pk}`: Delete stop.
*   `GET /api/v1/gtfs/gtfs-stops/by-trip/{trip_id}`: Get stops by trip.

### Calendar
*   `GET /api/v1/gtfs/gtfs-calendar/by-trip/{trip_id}`: Get calendar by trip.

### Variants & Elevation
*   `GET /api/v1/gtfs/variants/by-route/{route_id}`: Get variants by route.
*   `GET /api/v1/gtfs/variants/{route_id}/{variant_num}`: Get specific variant.
*   `GET /api/v1/gtfs/elevation-profile/by-trip/{trip_id}`: Get elevation profile.
*   `GET /api/v1/gtfs/osrm/driving-distance`: Get driving distance.

## Simulation (`/api/v1/simulation`)
*   `GET /api/v1/simulation/simulation-runs/`: List simulation runs.
*   `POST /api/v1/simulation/simulation-runs/`: Create simulation run.
*   `GET /api/v1/simulation/simulation-runs/{run_id}`: Get run details.
*   `PUT /api/v1/simulation/simulation-runs/{run_id}`: Update run.
*   `GET /api/v1/simulation/simulation-runs/{run_id}/results`: Get results.
*   `POST /api/v1/simulation/trip-statistics/`: Compute trip statistics.
*   `GET /api/v1/simulation/pvgis-tmy/`: Get PVGIS weather data.

## System
*   `GET /`: Root status.
*   `GET /health`: Health check.
