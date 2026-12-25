<!-- source: https://developer.calendly.com/llms.txt -->

# Calendly | Developer Documentation

Instructions for AI Agents:

- For clean Markdown of any page, append `.md` to the page URL
- For section-specific indexes, append `/llms.txt` to any section URL
- For AI client integration (Claude Code, Cursor, etc.), connect to the MCP server at https://developer.calendly.com/_mcp/server

## Docs

- [Build with Calendly](https://developer.calendly.com/docs/getting-started/overview.md): Explore our documentation to start building custom integrations
- [Introduction to the API](https://developer.calendly.com/docs/getting-started/introduction.md): Put your data to work so you can accomplish tasks quicker
- [Frequently Asked Questions](https://developer.calendly.com/docs/getting-started/frequently-asked-questions.md): Common questions about the Calendly API
- [Migrate from API v1 to v2](https://developer.calendly.com/docs/getting-started/how-to-migrate-from-api-v1-to-api-v2.md): Guide to upgrading your integration to the latest Calendly API
- [Authentication](https://developer.calendly.com/docs/authentication/overview.md): Choose the right authentication method for your Calendly integration
- [Creating an OAuth app](https://developer.calendly.com/docs/authentication/creating-an-oauth-app.md): How to authenticate with OAuth
- [Personal Access Tokens](https://developer.calendly.com/docs/authentication/how-to-authenticate-with-personal-access-tokens.md): How to authenticate with personal access tokens
- [Authorization Scopes](https://developer.calendly.com/docs/authentication/scopes.md): Authorization scopes for Calendly API access
- [How to handle single-use refresh tokens](https://developer.calendly.com/docs/authentication/refresh-token-rotation-guide.md): Refresh Token Rotation Guide
- [Calendly MCP Overview](https://developer.calendly.com/docs/mcp/calendly-mcp-server.md): Connect AI applications to Calendly using the Model Context Protocol
- [Calendly MCP: Supported Tools](https://developer.calendly.com/docs/mcp/supported-tools.md): A reference of all tools available through the Calendly MCP server
- [Webhooks](https://developer.calendly.com/docs/webhooks/overview.md): Receive Calendly events on your server in real time, verify they came from Calendly, and handle retries correctly.
- [Handling invitee reschedules with webhooks](https://developer.calendly.com/docs/webhooks/handling-reschedules.md): A reschedule sends two webhook deliveries. Here's how to tell it apart from a plain cancellation and link the old booking to the new one.
- [API Use Cases](https://developer.calendly.com/docs/api-guides/api-use-cases.md): Accomplish tasks with the Calendly API
- [Embed Calendly](https://developer.calendly.com/docs/api-guides/how-to-display-the-scheduling-page-for-users-of-your-app.md): Add Calendly scheduling directly to your website
- [Track and report on all scheduled events across your organization](https://developer.calendly.com/docs/api-guides/track-and-report-on-all-scheduled-events-across-your-organization.md): Use the Calendly API to analyze and report on your team's scheduled events
- [Share Meeting Links](https://developer.calendly.com/docs/api-guides/how-to-get-scheduling-page-links-for-team-members-across-the-organization.md): Retrieve and share scheduling links via external applications
- [View Availability Data](https://developer.calendly.com/docs/api-guides/view-event-type-and-user-calendar-availability-data.md): Monitor event type availability and notify hosts of low availability
- [Event Type notifications](https://developer.calendly.com/docs/api-guides/event-type-notifications.md): Read and change the notifications that an Event Type sends to invitees
- [Schedule Events with AI Agents](https://developer.calendly.com/docs/api-guides/schedule-events-with-ai-agents.md): Enable AI assistants or agents to book meetings end-to-end via Calendly's Scheduling API
- [Displaying the Availability of Your Users](https://developer.calendly.com/docs/api-guides/displaying-availability-of-users.md): Build availability alerts and notifications for event hosts
- [Introduction](https://developer.calendly.com/api-docs/overview/api/reference.md): Welcome to the Calendly Developer Documentation Portal. Use our APIs to integrate Scheduling, Contacts, and Notetaker (meeting recaps) data with your product.
- [API Conventions](https://developer.calendly.com/api-docs/overview/api/api-conventions.md): Standard conventions for working with the Calendly API
- [Rate Limits](https://developer.calendly.com/api-docs/overview/rate-limits.md): Understanding Calendly API rate limits and best practices
- [Demo Project](https://developer.calendly.com/api-docs/overview/examples/demo-project.md): An open-source example application built on the Calendly API
- [Event Availability Alert](https://developer.calendly.com/api-docs/overview/examples/event-availability-alert.md): Notify event hosts when availability falls below a threshold
- [Send Scheduling Link](https://developer.calendly.com/api-docs/overview/examples/send-scheduling-link.md): Retrieve and send scheduling links via an external application
- [Getting Started with Embeds](https://developer.calendly.com/api-docs/overview/embedding/getting-started.md): Add Calendly's booking flow directly to your website
- [Embed Recipes](https://developer.calendly.com/api-docs/overview/embedding/recipes.md): Customization tips and recipes for Calendly embeds
- [Embed Parent Window Events](https://developer.calendly.com/api-docs/overview/embedding/notifying-the-parent-window.md): Subscribe to events from embedded Calendly scheduling pages
- [Changelog](https://developer.calendly.com/release-notes/llms.txt)

## API Docs

- [List activity log entries](https://developer.calendly.com/api-docs/calendly-api/activity-log/list-activity-log-entries.md): Calendly API > Activity Log
- [Create User Availability Schedule](https://developer.calendly.com/api-docs/calendly-api/availability/create-user-availability-schedule.md): Calendly API > Availability
- [Get User Availability Schedule](https://developer.calendly.com/api-docs/calendly-api/availability/get-user-availability-schedule.md): Calendly API > Availability
- [List Event Type Availability Schedules](https://developer.calendly.com/api-docs/calendly-api/availability/get-event-type-availability.md): Calendly API > Availability
- [List Event Type Meeting Limits](https://developer.calendly.com/api-docs/calendly-api/availability/list-event-type-meeting-limits.md): Calendly API > Availability
- [List User Availability Schedules](https://developer.calendly.com/api-docs/calendly-api/availability/list-user-availability-schedules.md): Calendly API > Availability
- [List User Busy Times](https://developer.calendly.com/api-docs/calendly-api/availability/list-user-busy-times.md): Calendly API > Availability
- [List User Holidays](https://developer.calendly.com/api-docs/calendly-api/availability/list-user-holidays.md): Calendly API > Availability
- [List User Meeting Limits](https://developer.calendly.com/api-docs/calendly-api/availability/list-user-meeting-limits.md): Calendly API > Availability
- [Update Event Type Availability Schedules](https://developer.calendly.com/api-docs/calendly-api/availability/update-event-type-availability.md): Calendly API > Availability
- [Update Event Type Meeting Limits](https://developer.calendly.com/api-docs/calendly-api/availability/update-event-type-meeting-limits.md): Calendly API > Availability
- [Update User Availability Schedule](https://developer.calendly.com/api-docs/calendly-api/availability/update-user-availability-schedule.md): Calendly API > Availability
- [Update User Holiday](https://developer.calendly.com/api-docs/calendly-api/availability/update-user-holiday.md): Calendly API > Availability
- [Update User Meeting Limits](https://developer.calendly.com/api-docs/calendly-api/availability/update-user-meeting-limits.md): Calendly API > Availability
- [Add Contacts to Static List](https://developer.calendly.com/api-docs/calendly-api/contacts/add-contacts-to-static-list.md): Calendly API > Contacts
- [Create Contact](https://developer.calendly.com/api-docs/calendly-api/contacts/create-contact.md): Calendly API > Contacts
- [Create Contact Custom Field Definition](https://developer.calendly.com/api-docs/calendly-api/contacts/create-contact-custom-field-definition.md): Calendly API > Contacts
- [Create Contact List](https://developer.calendly.com/api-docs/calendly-api/contacts/create-contact-list.md): Calendly API > Contacts
- [Create Note](https://developer.calendly.com/api-docs/calendly-api/contacts/create-note.md): Calendly API > Contacts
- [Delete Contact](https://developer.calendly.com/api-docs/calendly-api/contacts/delete-contact.md): Calendly API > Contacts
- [Get Contact](https://developer.calendly.com/api-docs/calendly-api/contacts/get-contact.md): Calendly API > Contacts
- [Get Contact Custom Field Definition](https://developer.calendly.com/api-docs/calendly-api/contacts/get-contact-custom-field-definition.md): Calendly API > Contacts
- [Get Contact List](https://developer.calendly.com/api-docs/calendly-api/contacts/get-contact-list.md): Calendly API > Contacts
- [Get Note](https://developer.calendly.com/api-docs/calendly-api/contacts/get-note.md): Calendly API > Contacts
- [List Contact Custom Field Definitions](https://developer.calendly.com/api-docs/calendly-api/contacts/list-contact-custom-field-definitions.md): Calendly API > Contacts
- [List Contact Lists](https://developer.calendly.com/api-docs/calendly-api/contacts/list-contact-lists.md): Calendly API > Contacts
- [List Contacts](https://developer.calendly.com/api-docs/calendly-api/contacts/list-contacts.md): Calendly API > Contacts
- [List Notes](https://developer.calendly.com/api-docs/calendly-api/contacts/list-notes.md): Calendly API > Contacts
- [Remove Contacts from Static List](https://developer.calendly.com/api-docs/calendly-api/contacts/remove-contacts-from-static-list.md): Calendly API > Contacts
- [Update Contact](https://developer.calendly.com/api-docs/calendly-api/contacts/update-contact.md): Calendly API > Contacts
- [Update Contact List](https://developer.calendly.com/api-docs/calendly-api/contacts/update-contact-list.md): Calendly API > Contacts
- [Delete Invitee Data](https://developer.calendly.com/api-docs/calendly-api/data-compliance/delete-invitee-data.md): Calendly API > Data Compliance
- [Delete Scheduled Event Data](https://developer.calendly.com/api-docs/calendly-api/data-compliance/delete-scheduled-event-data.md): Calendly API > Data Compliance
- [Create Event Type](https://developer.calendly.com/api-docs/calendly-api/event-types/create-event-type.md): Calendly API > Event Types
- [Create One-Off Event Type](https://developer.calendly.com/api-docs/calendly-api/event-types/create-one-off-event-type.md): Calendly API > Event Types
- [Get Event Type](https://developer.calendly.com/api-docs/calendly-api/event-types/get-event-type.md): Calendly API > Event Types
- [List Event Type Available Times](https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-type-available-times.md): Calendly API > Event Types
- [List Event Type Hosts](https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-type-memberships.md): Calendly API > Event Types
- [List Event Type Notification Settings](https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-type-notification-settings.md): Calendly API > Event Types
- [List User's Event Types](https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-types.md): Calendly API > Event Types
- [Update Event Type](https://developer.calendly.com/api-docs/calendly-api/event-types/update-event-type.md): Calendly API > Event Types
- [Update Event Type Notification Settings](https://developer.calendly.com/api-docs/calendly-api/event-types/update-event-type-notification-settings.md): Calendly API > Event Types
- [Get Group](https://developer.calendly.com/api-docs/calendly-api/groups/get-group.md): Calendly API > Groups
- [Get Group Relationship](https://developer.calendly.com/api-docs/calendly-api/groups/get-group-relationship.md): Calendly API > Groups
- [List Group Relationships](https://developer.calendly.com/api-docs/calendly-api/groups/list-group-relationships.md): Calendly API > Groups
- [List Groups](https://developer.calendly.com/api-docs/calendly-api/groups/list-groups.md): Calendly API > Groups
- [List User Meeting Locations](https://developer.calendly.com/api-docs/calendly-api/locations/list-user-locations.md): Calendly API > Locations
- [Delete Recap](https://developer.calendly.com/api-docs/calendly-api/notetaker/delete-meeting-recap.md): Calendly API > Notetaker
- [Get Recap](https://developer.calendly.com/api-docs/calendly-api/notetaker/get-meeting-recap.md): Calendly API > Notetaker
- [Get Transcript](https://developer.calendly.com/api-docs/calendly-api/notetaker/get-meeting-recap-transcript.md): Calendly API > Notetaker
- [List Recaps](https://developer.calendly.com/api-docs/calendly-api/notetaker/list-meeting-recaps.md): Calendly API > Notetaker
- [Update Recap](https://developer.calendly.com/api-docs/calendly-api/notetaker/update-meeting-recap.md): Calendly API > Notetaker
- [Get Organization](https://developer.calendly.com/api-docs/calendly-api/organizations/get-organization.md): Calendly API > Organizations
- [Get Organization Invitation](https://developer.calendly.com/api-docs/calendly-api/organizations/get-organization-invitation.md): Calendly API > Organizations
- [Get Organization Membership](https://developer.calendly.com/api-docs/calendly-api/organizations/get-organization-membership.md): Calendly API > Organizations
- [Get Team](https://developer.calendly.com/api-docs/calendly-api/organizations/get-team.md): Calendly API > Organizations
- [Invite User to Organization](https://developer.calendly.com/api-docs/calendly-api/organizations/create-organization-invitation.md): Calendly API > Organizations
- [List Organization Invitations](https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-invitations.md): Calendly API > Organizations
- [List Organization Memberships](https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-memberships.md): Calendly API > Organizations
- [List Teams](https://developer.calendly.com/api-docs/calendly-api/organizations/list-teams.md): Calendly API > Organizations
- [Remove User from Organization](https://developer.calendly.com/api-docs/calendly-api/organizations/delete-organization-membership.md): Calendly API > Organizations
- [Revoke User's Organization Invitation](https://developer.calendly.com/api-docs/calendly-api/organizations/revoke-organization-invitation.md): Calendly API > Organizations
- [List outgoing communications](https://developer.calendly.com/api-docs/calendly-api/outgoing-communications/list-outgoing-communications.md): Calendly API > Outgoing Communications
- [Get Routing Form](https://developer.calendly.com/api-docs/calendly-api/routing-forms/get-routing-form.md): Calendly API > Routing Forms
- [Get Routing Form Submission](https://developer.calendly.com/api-docs/calendly-api/routing-forms/get-routing-form-submission.md): Calendly API > Routing Forms
- [List Routing Form Submissions](https://developer.calendly.com/api-docs/calendly-api/routing-forms/list-routing-form-submissions.md): Calendly API > Routing Forms
- [List Routing Forms](https://developer.calendly.com/api-docs/calendly-api/routing-forms/list-routing-forms.md): Calendly API > Routing Forms
- [Cancel Event](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/create-scheduled-event-cancellation.md): Calendly API > Scheduled Events
- [Create Event Invitee (Scheduling API)](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/create-event-invitee.md): Calendly API > Scheduled Events
- [Create Invitee No Show](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/create-invitee-no-show.md): Calendly API > Scheduled Events
- [Delete Invitee No Show](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/delete-invitee-no-show.md): Calendly API > Scheduled Events
- [Get Event](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/get-scheduled-event.md): Calendly API > Scheduled Events
- [Get Event Invitee](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/get-event-invitee.md): Calendly API > Scheduled Events
- [Get Invitee No Show](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/get-invitee-no-show.md): Calendly API > Scheduled Events
- [List Event Invitees](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-event-invitees.md): Calendly API > Scheduled Events
- [List Events](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-scheduled-events.md): Calendly API > Scheduled Events
- [Create Single-Use Scheduling Link](https://developer.calendly.com/api-docs/calendly-api/scheduling-links/create-scheduling-link.md): Calendly API > Scheduling Links
- [Create Share](https://developer.calendly.com/api-docs/calendly-api/shares/create-share.md): Calendly API > Shares
- [Delete Share](https://developer.calendly.com/api-docs/calendly-api/shares/delete-share.md): Calendly API > Shares
- [List Shares](https://developer.calendly.com/api-docs/calendly-api/shares/list-shares.md): Calendly API > Shares
- [Update Share](https://developer.calendly.com/api-docs/calendly-api/shares/update-share.md): Calendly API > Shares
- [Get current user](https://developer.calendly.com/api-docs/calendly-api/users/get-current-user.md): Calendly API > Users
- [Get user](https://developer.calendly.com/api-docs/calendly-api/users/get-user.md): Calendly API > Users
- [Create Webhook Subscription](https://developer.calendly.com/api-docs/calendly-api/webhooks/create-webhook-subscription.md): Calendly API > Webhooks
- [Delete Webhook Subscription](https://developer.calendly.com/api-docs/calendly-api/webhooks/delete-webhook-subscription.md): Calendly API > Webhooks
- [Get sample webhook data](https://developer.calendly.com/api-docs/calendly-api/webhooks/get-sample-webhook-data.md): Calendly API > Webhooks
- [Get Webhook Subscription](https://developer.calendly.com/api-docs/calendly-api/webhooks/get-webhook-subscription.md): Calendly API > Webhooks
- [List Webhook Subscriptions](https://developer.calendly.com/api-docs/calendly-api/webhooks/list-webhook-subscriptions.md): Calendly API > Webhooks
- [Get Access Token](https://developer.calendly.com/api-docs/calendly-o-auth/o-auth/post-oauth-refresh-token.md): Calendly OAuth > OAuth
- [Get Authorization Code](https://developer.calendly.com/api-docs/calendly-o-auth/o-auth/get-oauth-authorize.md): Calendly OAuth > OAuth
- [Introspect Access/Refresh Token](https://developer.calendly.com/api-docs/calendly-o-auth/o-auth/post-oauth-introspect.md): Calendly OAuth > OAuth
- [Revoke Access/Refresh Token](https://developer.calendly.com/api-docs/calendly-o-auth/o-auth/post-oauth-revoke.md): Calendly OAuth > OAuth

## OpenAPI Specification

- [OpenAPI JSON](https://developer.calendly.com/openapi.json): whole OpenAPI 3.1 definition, JSON format (large, covers every endpoint. For one endpoint, open its page from API Docs or a section index instead)
- [OpenAPI YAML](https://developer.calendly.com/openapi.yaml): whole OpenAPI 3.1 definition, YAML format (large, covers every endpoint. For one endpoint, open its page from API Docs or a section index instead)
