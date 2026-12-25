/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use nserror::nsresult;
use nsstring::nsCString;
use xpcom::{
    RefPtr,
    interfaces::{IExchangeMessageSyncListener, IHeaderBlock},
};

use super::{SafeListener, SafeListenerWrapper};

/// See [`SafeListenerWrapper`].
pub type SafeExchangeMessageSyncListener = SafeListenerWrapper<IExchangeMessageSyncListener>;

pub struct MessageSyncDetails<'a> {
    pub message_id: &'a str,
    pub header_block: RefPtr<IHeaderBlock>,
    pub message_size: u32,
    pub is_read: bool,
    pub is_flagged: bool,
    pub preview_text: &'a str,
    pub has_attachments: bool,
}

impl SafeExchangeMessageSyncListener {
    /// Convert types and forward to
    /// [`IExchangeMessageSyncListener::OnMessageCreated`].
    pub fn on_message_created(&self, message: &MessageSyncDetails<'_>) -> Result<(), nsresult> {
        let message_id = nsCString::from(message.message_id);
        let preview = nsCString::from(message.preview_text);

        // SAFETY: We have converted all of the inputs into the appropriate
        // types to cross the Rust/C++ boundary.
        unsafe {
            self.0.OnMessageCreated(
                &raw const *message_id,
                message.header_block.coerce(),
                message.message_size,
                message.is_read,
                message.is_flagged,
                &raw const *preview,
                message.has_attachments,
            )
        }
        .to_result()
    }

    /// Convert types and forward to
    /// [`IExchangeMessageSyncListener::OnMessageUpdated`].
    pub fn on_message_updated(&self, message: &MessageSyncDetails<'_>) -> Result<(), nsresult> {
        let message_id = nsCString::from(message.message_id);
        let preview = nsCString::from(message.preview_text);

        // SAFETY: We have converted all of the inputs into the appropriate
        // types to cross the Rust/C++ boundary.
        unsafe {
            self.0.OnMessageUpdated(
                &raw const *message_id,
                message.header_block.coerce(),
                message.message_size,
                message.is_read,
                message.is_flagged,
                &raw const *preview,
                message.has_attachments,
            )
        }
        .to_result()
    }

    /// Convert types and forward to
    /// [`IExchangeMessageSyncListener::OnMessageDeleted`].
    pub fn on_message_deleted<S: AsRef<str>>(&self, message_id: S) -> Result<(), nsresult> {
        let ews_id = nsCString::from(message_id.as_ref());
        // SAFETY: We have converted all of the inputs into the appropriate
        // types to cross the Rust/C++ boundary.
        unsafe { self.0.OnMessageDeleted(&raw const *ews_id) }.to_result()
    }

    /// Convert types and forward to
    /// [`IExchangeMessageSyncListener::OnReadStatusChanged`].
    pub fn on_read_status_changed<S: AsRef<str>>(
        &self,
        message_id: S,
        is_read: bool,
    ) -> Result<(), nsresult> {
        let ews_id = nsCString::from(message_id.as_ref());
        // SAFETY: We have converted all of the inputs into the appropriate
        // types to cross the Rust/C++ boundary.
        unsafe { self.0.OnReadStatusChanged(&raw const *ews_id, is_read) }.to_result()
    }

    /// Convert types and forward to
    /// [`IExchangeMessageSyncListener::OnSyncStateTokenChanged`].
    pub fn on_sync_state_token_changed(&self, sync_state_token: &str) -> Result<(), nsresult> {
        let sync_state = nsCString::from(sync_state_token);
        // SAFETY: We have converted all of the inputs into the appropriate
        // types to cross the Rust/C++ boundary.
        unsafe { self.0.OnSyncStateTokenChanged(&raw const *sync_state) }.to_result()
    }
}

impl SafeListener for SafeExchangeMessageSyncListener {
    type OnSuccessArg = ();
    type OnFailureArg = ();

    /// Forward to [`IExchangeMessageSyncListener::OnSyncComplete`].
    fn on_success(&self, _arg: ()) -> Result<(), nsresult> {
        // SAFETY: Callback takes no arguments.
        unsafe { self.0.OnSyncComplete() }.to_result()
    }
}
