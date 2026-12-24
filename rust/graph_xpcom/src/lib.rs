/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::sync::Arc;

use nserror::{NS_ERROR_FAILURE, NS_ERROR_INVALID_ARG, NS_OK, nsresult};
use nsstring::{nsACString, nsCString};
use protocol_shared::{
    client::ProtocolClient,
    safe_xpcom::{
        SafeExchangeAccountInfo, SafeExchangeFolderInfo, SafeExchangeFolderListener,
        SafeExchangeMessageCreateListener, SafeExchangeMessageFetchListener,
        SafeExchangeMessageSyncListener, SafeExchangeSimpleOperationListener, SafeUrlListener,
        calendar_listener::SafeCalendarListener, event_description::EventDescription,
        event_listener::SafeGraphCalendarEventListener, uri::SafeUri,
    },
    xpcom_io,
};

use thin_vec::ThinVec;
use url::Url;
use xpcom::{
    RefPtr,
    interfaces::{
        IExchangeAccountInfo, IExchangeClient, IExchangeFolderInfo, IExchangeFolderListener,
        IExchangeMessageCreateListener, IExchangeMessageFetchListener,
        IExchangeMessageSyncListener, IExchangeSimpleOperationListener,
        IGraphCalendarDiscoveryListener, IGraphCalendarEventListener, IGraphEventDescription,
        nsIInputStream, nsIMsgIncomingServer, nsIURI, nsIUrlListener,
    },
    xpcom_method,
};

use crate::client::XpComGraphClient;

mod client;
mod error;
mod outgoing;
pub mod telemetry_recorder;

/// `XpcomEwsBridge` provides an XPCOM interface implementation for mediating
/// between C++ consumers and an async Rust Graph API client.
#[xpcom::xpcom(implement(IExchangeClient, IGraphCalendarClient), atomic)]
pub struct XpcomGraphBridge {
    client: Arc<XpComGraphClient<nsIMsgIncomingServer>>,
    incoming_server_key: nsCString,
}

impl XpcomGraphBridge {
    /// Instantiates a new [`XpcomGraphBridge`] and returns it as an
    /// [`IExchangeClient`].
    // See the documentation for `OperationSender::new()` regarding the use of
    // `Arc`.
    #[allow(clippy::arc_with_non_send_sync)]
    pub fn new_client(
        endpoint: &nsACString,
        server: RefPtr<nsIMsgIncomingServer>,
    ) -> Result<RefPtr<IExchangeClient>, nsresult> {
        log::debug!("Initializing XpcomGraphBridge with endpoint {endpoint}");

        let endpoint = Url::parse(&endpoint.to_utf8()).or(Err(NS_ERROR_INVALID_ARG))?;

        let mut incoming_server_key = nsCString::new();
        unsafe { server.GetKey(&raw mut *incoming_server_key) }.to_result()?;

        let client = XpComGraphClient::new(server, endpoint)?;
        let client = Arc::new(client);

        let bridge = XpcomGraphBridge::allocate(InitXpcomGraphBridge {
            client,
            incoming_server_key,
        });
        bridge.query_interface().ok_or(NS_ERROR_FAILURE)
    }

    xpcom_method!(incoming_server_key => GetIncomingServerKey() -> nsACString);
    fn incoming_server_key(&self) -> Result<nsCString, nsresult> {
        Ok(self.incoming_server_key.clone())
    }

    xpcom_method!(base_uri => GetBaseURI() -> *const nsIURI);
    fn base_uri(&self) -> Result<RefPtr<nsIURI>, nsresult> {
        let uri = self.client.base_api_url()?.to_string();
        let uri = SafeUri::new(uri)?;
        Ok(uri.into())
    }

    xpcom_method!(running => GetRunning() -> bool);
    fn running(&self) -> Result<bool, nsresult> {
        Ok(self.client.running())
    }

    xpcom_method!(idle => GetIdle() -> bool);
    fn idle(&self) -> Result<bool, nsresult> {
        Ok(self.client.idle())
    }

    xpcom_method!(shutdown => Shutdown());
    fn shutdown(&self) -> Result<(), nsresult> {
        let client = self.client.clone();
        moz_task::spawn_local("shutdown", client.shutdown()).detach();
        Ok(())
    }

    xpcom_method!(check_connectivity => CheckConnectivity(listener: *const nsIUrlListener) -> *const nsIURI);
    fn check_connectivity(&self, listener: &nsIUrlListener) -> Result<RefPtr<nsIURI>, nsresult> {
        let client = self.client.clone();

        let uri = client.base_api_url()?.to_string();
        let uri = SafeUri::new(uri)?;

        let listener = SafeUrlListener::new(listener);

        // The client operation is async and we want it to survive the end of
        // this scope, so spawn it as a detached `moz_task`.
        moz_task::spawn_local(
            "check_connectivity",
            client.check_connectivity(uri.clone(), listener),
        )
        .detach();

        Ok(uri.into())
    }

    xpcom_method!(sync_folder_hierarchy => SyncFolderHierarchy(
        account_info: *const IExchangeAccountInfo,
        listener: *const IExchangeFolderListener,
        sync_state: *const nsACString
    ));
    fn sync_folder_hierarchy(
        &self,
        account_info: &IExchangeAccountInfo,
        listener: &IExchangeFolderListener,
        sync_state: &nsACString,
    ) -> Result<(), nsresult> {
        let sync_state = if sync_state.is_empty() {
            None
        } else {
            Some(sync_state.to_utf8().into_owned())
        };

        let client = self.client.clone();

        moz_task::spawn_local(
            "sync_folder_hierarchy",
            client.sync_folder_hierarchy(
                SafeExchangeAccountInfo::new(account_info),
                SafeExchangeFolderListener::new(listener),
                sync_state,
            ),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(create_folder => CreateFolder(
        listener: *const IExchangeSimpleOperationListener,
        parent_id: *const nsACString,
        name: *const nsACString
    ));
    fn create_folder(
        &self,
        listener: &IExchangeSimpleOperationListener,
        parent_id: &nsACString,
        name: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        moz_task::spawn_local(
            "create_folder",
            client.create_folder(
                SafeExchangeSimpleOperationListener::new(listener),
                parent_id.to_utf8().into_owned(),
                name.to_utf8().into_owned(),
            ),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(delete_folder => DeleteFolder(
        listener: *const IExchangeSimpleOperationListener,
        folder_id: *const nsACString
    ));
    fn delete_folder(
        &self,
        listener: &IExchangeSimpleOperationListener,
        folder_id: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "delete_folder",
            client.delete_folders(folder_id.to_string(), listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(empty_folder => EmptyFolder(
        listener: *const IExchangeSimpleOperationListener,
        folder_id: *const nsACString,
        subfolder_ids: *const ThinVec<nsCString>,
        message_ids: *const ThinVec<nsCString>
    ));
    fn empty_folder(
        &self,
        listener: &IExchangeSimpleOperationListener,
        folder_id: &nsACString,
        subfolder_ids: &ThinVec<nsCString>,
        message_ids: &ThinVec<nsCString>,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let folder_id = folder_id.to_string();
        let subfolder_ids = subfolder_ids.iter().map(ToString::to_string).collect();
        let message_ids = message_ids.iter().map(ToString::to_string).collect();

        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "empty_folder",
            client.empty_folder(folder_id, subfolder_ids, message_ids, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(update_folder => UpdateFolder(
        listener: *const IExchangeSimpleOperationListener,
        folder_id: *const nsACString,
        folder_name: *const nsACString
    ));
    fn update_folder(
        &self,
        listener: &IExchangeSimpleOperationListener,
        folder_id: &nsACString,
        folder_name: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        moz_task::spawn_local(
            "update_folder",
            client.update_folder(
                folder_id.to_utf8().into_owned(),
                folder_name.to_utf8().into_owned(),
                SafeExchangeSimpleOperationListener::new(listener),
            ),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(sync_messages_for_folder => SyncMessagesForFolder(
        folder_info: *const IExchangeFolderInfo,
        listener: *const IExchangeMessageSyncListener,
        folder_id: *const nsACString,
        sync_state: *const nsACString
    ));
    fn sync_messages_for_folder(
        &self,
        folder_info: &IExchangeFolderInfo,
        listener: &IExchangeMessageSyncListener,
        folder_id: &nsACString,
        sync_state: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let listener = SafeExchangeMessageSyncListener::new(listener);
        let folder_id = folder_id.to_utf8().to_string();
        let sync_state = if sync_state.is_empty() {
            None
        } else {
            Some(sync_state.to_utf8().to_string())
        };

        moz_task::spawn_local(
            "sync_messages_for_folder",
            client.sync_messages_for_folder(
                SafeExchangeFolderInfo::new(folder_info),
                listener,
                folder_id,
                sync_state,
            ),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(get_message => GetMessage(
        callbacks: *const IExchangeMessageFetchListener,
        id: *const nsACString
    ));
    fn get_message(
        &self,
        listener: &IExchangeMessageFetchListener,
        id: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let listener = SafeExchangeMessageFetchListener::new(listener);
        let id = id.to_utf8().to_string();

        moz_task::spawn_local("get_message", client.get_message(listener, id)).detach();

        Ok(())
    }

    xpcom_method!(change_read_status => ChangeReadStatus(
        listener: *const IExchangeSimpleOperationListener,
        message_ids: *const ThinVec<nsCString>,
        is_read: bool
    ));
    fn change_read_status(
        &self,
        listener: &IExchangeSimpleOperationListener,
        message_ids: &ThinVec<nsCString>,
        is_read: bool,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();
        let message_ids = message_ids.into_iter().map(ToString::to_string).collect();
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "change_read_status",
            client.change_read_status(message_ids, is_read, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(change_flag_status => ChangeFlagStatus(
        listener: *const IExchangeSimpleOperationListener,
        message_ids: *const ThinVec<nsCString>,
        is_flagged: bool
    ));
    fn change_flag_status(
        &self,
        listener: &IExchangeSimpleOperationListener,
        message_ids: &ThinVec<nsCString>,
        is_flagged: bool,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();
        let message_ids = message_ids.into_iter().map(ToString::to_string).collect();
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "change_flag_status",
            client.change_flag_status(message_ids, is_flagged, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(change_read_status_all => ChangeReadStatusAll(
        listener: *const IExchangeSimpleOperationListener,
        folder_ids: *const ThinVec<nsCString>,
        is_read: bool,
        suppress_read_receipts: bool
    ));
    fn change_read_status_all(
        &self,
        listener: &IExchangeSimpleOperationListener,
        folder_ids: &ThinVec<nsCString>,
        is_read: bool,
        suppress_read_receipts: bool,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();
        let folder_ids = folder_ids.into_iter().map(ToString::to_string).collect();
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "change_read_status_all",
            client.change_read_status_all(folder_ids, is_read, suppress_read_receipts, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(create_message => CreateMessage(
        listener: *const IExchangeMessageCreateListener,
        folder_id: *const nsACString,
        is_draft: bool,
        is_read: bool,
        message_stream: *const nsIInputStream
    ));
    fn create_message(
        &self,
        listener: &IExchangeMessageCreateListener,
        folder_id: &nsACString,
        is_draft: bool,
        is_read: bool,
        message_stream: &nsIInputStream,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let content = xpcom_io::read_stream(message_stream)?;

        moz_task::spawn_local(
            "sync_folder_hierarchy",
            client.create_message(
                folder_id.to_string(),
                is_draft,
                is_read,
                content,
                SafeExchangeMessageCreateListener::new(listener),
            ),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(move_items => MoveItems(
        listener: *const IExchangeSimpleOperationListener,
        destination_folder_id: *const nsACString,
        item_ids: *const ThinVec<nsCString>
    ));
    fn move_items(
        &self,
        listener: &IExchangeSimpleOperationListener,
        destination_folder_id: &nsACString,
        item_ids: &ThinVec<nsCString>,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let destination_folder_id = destination_folder_id.to_string();
        let item_ids = item_ids.iter().map(ToString::to_string).collect();
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "move_messages",
            client.move_messages(destination_folder_id, item_ids, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(copy_items => CopyItems(
        listener: *const IExchangeSimpleOperationListener,
        destination_folder_id: *const nsACString,
        item_ids: *const ThinVec<nsCString>
    ));
    fn copy_items(
        &self,
        listener: &IExchangeSimpleOperationListener,
        destination_folder_id: &nsACString,
        item_ids: &ThinVec<nsCString>,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let destination_folder_id = destination_folder_id.to_string();
        let item_ids = item_ids.iter().map(ToString::to_string).collect();
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "copy_messages",
            client.copy_messages(destination_folder_id, item_ids, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(move_folders => MoveFolders(
        listener: *const IExchangeSimpleOperationListener,
        destination_folder_id: *const nsACString,
        folder_ids: *const ThinVec<nsCString>
    ));
    fn move_folders(
        &self,
        listener: &IExchangeSimpleOperationListener,
        destination_folder_id: &nsACString,
        folder_ids: &ThinVec<nsCString>,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let destination_folder_id = destination_folder_id.to_string();
        let folder_ids = folder_ids.iter().map(ToString::to_string).collect();

        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "move_folders",
            client.move_folders(destination_folder_id, folder_ids, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(copy_folders => CopyFolders(
        callbacks: *const IExchangeSimpleOperationListener,
        destination_folder_id: *const nsACString,
        folder_ids: *const ThinVec<nsCString>
    ));
    fn copy_folders(
        &self,
        listener: &IExchangeSimpleOperationListener,
        destination_folder_id: &nsACString,
        folder_ids: &ThinVec<nsCString>,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let destination_folder_id = destination_folder_id.to_string();
        let folder_ids = folder_ids.iter().map(ToString::to_string).collect();

        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "copy_folders",
            client.copy_folders(destination_folder_id, folder_ids, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(delete_messages => DeleteMessages(
        listener: *const IExchangeSimpleOperationListener,
        message_ids: *const ThinVec<nsCString>
    ));
    fn delete_messages(
        &self,
        listener: &IExchangeSimpleOperationListener,
        message_ids: &ThinVec<nsCString>,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let message_ids = message_ids.iter().map(ToString::to_string).collect();
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "delete_messages",
            client.delete_messages(message_ids, listener),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(mark_items_as_junk => MarkItemsAsJunk(
        listener: *const IExchangeSimpleOperationListener,
        ews_ids: *const ThinVec<nsCString>,
        is_junk: bool,
        legacyDestinationFolderId: *const nsACString
    ));
    fn mark_items_as_junk(
        &self,
        listener: &IExchangeSimpleOperationListener,
        ews_ids: &ThinVec<nsCString>,
        _is_junk: bool,
        legacy_destination_folder_id: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let ews_ids = ews_ids.iter().map(ToString::to_string).collect();
        let legacy_destination_folder_id = legacy_destination_folder_id.to_utf8().into_owned();

        // NOTE: The is_junk parameter is unused because the Graph 1.0 API does not support a mark
        // as junk operation. Instead, we use the caller-supplied legacy_destination_folder_id
        // parameter to initiate a move to the caller-requested folder.
        moz_task::spawn_local(
            "mark_items_as_junk",
            client.mark_items_as_junk(
                legacy_destination_folder_id,
                ews_ids,
                SafeExchangeSimpleOperationListener::new(listener),
            ),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(detect_calendars => DetectCalendars(
        listener: *const IGraphCalendarDiscoveryListener
    ));
    fn detect_calendars(&self, listener: &IGraphCalendarDiscoveryListener) -> Result<(), nsresult> {
        let client = self.client.clone();

        let listener = SafeCalendarListener::new(listener);

        moz_task::spawn_local("detect_calendars", client.detect_calendars(listener)).detach();

        Ok(())
    }

    xpcom_method!(sync_calendar_events => SyncCalendarEvents(
        calendar_id: *const nsACString,
        listener: *const IGraphCalendarEventListener,
        sync_state: *const nsACString
    ));
    fn sync_calendar_events(
        &self,
        calendar_id: &nsACString,
        listener: &IGraphCalendarEventListener,
        sync_state: &nsACString,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let listener = SafeGraphCalendarEventListener::new(listener);

        let sync_state = if sync_state.is_empty() {
            None
        } else {
            Some(sync_state.to_utf8().to_string())
        };

        moz_task::spawn_local(
            "sync_calendar_items",
            client.sync_calendar_items(listener, calendar_id.to_string(), sync_state),
        )
        .detach();

        Ok(())
    }

    xpcom_method!(create_calendar_event => CreateCalendarEvent(
        calendar_id: *const nsACString,
        title: *const nsACString,
        start_date_time: *const nsACString,
        start_timezone: *const nsACString,
        end_date_time: *const nsACString,
        end_timezone: *const nsACString,
        is_all_day: bool,
        description: *const IGraphEventDescription,
        attendee_email_addresses: *const ThinVec<nsCString>,
        attendee_common_names: *const ThinVec<nsCString>,
        attendee_types: *const ThinVec<nsCString>,
        listener: *const IExchangeSimpleOperationListener
    ));
    fn create_calendar_event(
        &self,
        calendar_id: &nsACString,
        title: &nsACString,
        start_date_time: &nsACString,
        start_timezone: &nsACString,
        end_date_time: &nsACString,
        end_timezone: &nsACString,
        is_all_day: bool,
        description: &IGraphEventDescription,
        attendee_email_addresses: &ThinVec<nsCString>,
        attendee_common_names: &ThinVec<nsCString>,
        attendee_types: &ThinVec<nsCString>,
        listener: &IExchangeSimpleOperationListener,
    ) -> Result<(), nsresult> {
        let client = self.client.clone();

        let description = EventDescription::from_xpcom(description)?;
        let listener = SafeExchangeSimpleOperationListener::new(listener);

        moz_task::spawn_local(
            "create_calendar_event",
            client.create_calendar_event(
                calendar_id.to_string(),
                title.to_string(),
                start_date_time.to_string(),
                start_timezone.to_string(),
                end_date_time.to_string(),
                end_timezone.to_string(),
                is_all_day,
                description,
                attendee_email_addresses
                    .iter()
                    .map(|s| s.to_utf8().into_owned())
                    .collect::<Vec<_>>(),
                attendee_common_names
                    .iter()
                    .map(|s| s.to_utf8().into_owned())
                    .collect::<Vec<_>>(),
                attendee_types
                    .iter()
                    .map(|s| s.to_utf8().into_owned())
                    .collect::<Vec<_>>(),
                listener,
            ),
        )
        .detach();

        Ok(())
    }
}
