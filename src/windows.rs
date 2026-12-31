//! Native Windows hooks. Reject reparse points and files that another
//! non-administrator can change. Do not grant privileges or change ACLs.
use std::{
    fs::Metadata,
    io,
    os::windows::{
        ffi::OsStrExt,
        fs::MetadataExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::Path,
    process::Child,
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::{GENERIC_ALL, GENERIC_WRITE, LocalFree},
    Security::{
        ACCESS_ALLOWED_ACE, ACE_HEADER,
        Authorization::{GetNamedSecurityInfoW, SE_FILE_OBJECT},
        DACL_SECURITY_INFORMATION, EqualSid, GetAce, GetTokenInformation, INHERIT_ONLY_ACE,
        IsWellKnownSid, OWNER_SECURITY_INFORMATION, TOKEN_QUERY, TOKEN_USER, TokenUser,
        WinBuiltinAdministratorsSid, WinCreatorOwnerSid, WinLocalSystemSid,
    },
    Storage::FileSystem::{
        DELETE, FILE_APPEND_DATA, FILE_ATTRIBUTE_REPARSE_POINT, FILE_DELETE_CHILD,
        FILE_WRITE_ATTRIBUTES, FILE_WRITE_DATA, FILE_WRITE_EA, WRITE_DAC, WRITE_OWNER,
    },
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
            SetInformationJobObject,
        },
        SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE},
        Threading::{GetCurrentProcess, OpenProcessToken},
    },
};

pub fn trusted(path: &Path, meta: &Metadata) -> bool {
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return false;
    }
    let path = path
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect::<Vec<_>>();
    let mut token = null_mut();
    let mut owner = null_mut();
    let mut acl = null_mut();
    let mut descriptor = null_mut();
    // SAFETY: the token handle and aligned TokenUser buffer live through all
    // SID comparisons. GetNamedSecurityInfoW owns the backing descriptor for
    // the owner, ACL and ACE pointers. Free it once after the last comparison.
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let token = OwnedHandle::from_raw_handle(token);
        let mut buf = [0usize; 64];
        let mut size = 0u32;
        if GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            buf.as_mut_ptr().cast(),
            size_of_val(&buf) as u32,
            &mut size,
        ) == 0
        {
            return false;
        }
        let user = (*buf.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        if GetNamedSecurityInfoW(
            path.as_ptr(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            null_mut(),
            &mut acl,
            null_mut(),
            &mut descriptor,
        ) != 0
        {
            return false;
        }
        let trusted = !owner.is_null()
            && !acl.is_null()
            && EqualSid(owner, user) != 0
            && (0..u32::from((*acl).AceCount)).all(|index| {
                let mut raw = null_mut();
                if GetAce(acl, index, &mut raw) == 0 || raw.is_null() {
                    return false;
                }
                let header = &*raw.cast::<ACE_HEADER>();
                match u32::from(header.AceType) {
                    ACCESS_DENIED_ACE_TYPE => true,
                    ACCESS_ALLOWED_ACE_TYPE
                        if usize::from(header.AceSize) >= size_of::<ACCESS_ALLOWED_ACE>() =>
                    {
                        let ace = &*raw.cast::<ACCESS_ALLOWED_ACE>();
                        let write = GENERIC_ALL
                            | GENERIC_WRITE
                            | FILE_WRITE_DATA
                            | FILE_APPEND_DATA
                            | FILE_WRITE_EA
                            | FILE_DELETE_CHILD
                            | FILE_WRITE_ATTRIBUTES
                            | DELETE
                            | WRITE_DAC
                            | WRITE_OWNER;
                        let sid = std::ptr::addr_of!(ace.SidStart).cast_mut().cast();
                        ace.Mask & write == 0
                            || EqualSid(sid, user) != 0
                            || IsWellKnownSid(sid, WinLocalSystemSid) != 0
                            || IsWellKnownSid(sid, WinBuiltinAdministratorsSid) != 0
                            || (u32::from(header.AceFlags) & INHERIT_ONLY_ACE != 0
                                && IsWellKnownSid(sid, WinCreatorOwnerSid) != 0)
                    }
                    _ => false,
                }
            });
        LocalFree(descriptor);
        trusted
    }
}

// Keep the reviewer tree tied to this hook even if Codex cancels it abruptly.
pub fn job(child: &Child) -> io::Result<OwnedHandle> {
    // SAFETY: only the unnamed job handle is owned here. The child handle
    // remains borrowed. The limits structure contains no borrowed pointers.
    unsafe {
        let handle = CreateJobObjectW(null(), null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let handle = OwnedHandle::from_raw_handle(handle);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            std::ptr::addr_of!(limits).cast(),
            size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(handle.as_raw_handle(), child.as_raw_handle()) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(handle)
    }
}
