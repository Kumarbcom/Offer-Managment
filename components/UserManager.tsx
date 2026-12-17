

import React, { useState } from 'react';
import type { User, Customer } from '../types';
import { SALES_PERSON_NAMES } from '../constants';

interface UserManagerProps {
  users: User[] | null;
  setUsers: (users: React.SetStateAction<User[]>) => Promise<void>;
  currentUser: User;
  customers: Customer[];
}

const ROLES: User['role'][] = ['Admin', 'Sales Person', 'Management', 'SCM', 'Viewer', 'Customer'];
const ALL_USER_NAMES: User['name'][] = ['Kumar', 'Vandita', 'Ranjan', 'Gurudatta', 'Purshothama', 'DC Venugopal', 'Rachana', 'Mohan', 'Geetha', ...SALES_PERSON_NAMES];

export const UserManager: React.FC<UserManagerProps> = ({ users, setUsers, currentUser, customers }) => {
  const [editingUser, setEditingUser] = useState<Partial<User> | null>(null);

  const handleEdit = (user: User) => {
    setEditingUser({ ...user });
  };

  const handleSave = async () => {
    if (!editingUser || !editingUser.name || !editingUser.role) {
        alert("Username and Role are required.");
        return;
    }
    
    try {
      await setUsers(prevUsers => {
          const currentUsers = prevUsers || [];
          const isNew = !currentUsers.some(u => u.name === editingUser.name);
          
          if (isNew) {
              const newUser: User = {
                  name: editingUser.name!,
                  role: editingUser.role!,
                  password: editingUser.password || '123456',
                  ...(editingUser.role === 'Customer' && editingUser.customerId && { customerId: editingUser.customerId })
              };
              return [...currentUsers, newUser];
          } else {
              // Use a merge operation to safely update the user without losing data.
              return currentUsers.map(u => (u.name === editingUser.name ? { ...u, ...editingUser } : u));
          }
      });
      setEditingUser(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'An unknown error occurred while saving the user.');
      console.error('Failed to save user:', error);
    }
  };

  const handleDelete = async (userName: User['name']) => {
    if (userName === currentUser.name) {
      alert("You cannot delete your own account.");
      return;
    }
    if(window.confirm(`Are you sure you want to delete user "${userName}"?`)){
        await setUsers(prevUsers => {
          const currentUsers = prevUsers || [];
          return currentUsers.filter(u => u.name !== userName);
        });
    }
  };

  const handleAddNew = () => {
      setEditingUser({ role: 'Viewer' });
  }

  if (!users) return <div>Loading users...</div>;

  return (
    <div className="bg-white p-6 rounded-lg shadow-md">
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-2xl font-bold text-gray-800">User Management</h2>
        <button onClick={handleAddNew} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 px-4 rounded-md">
          Add New User
        </button>
      </div>
      
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Username</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Role</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Password</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
              {users.map(user => (
                <tr key={user.name}>
                  {editingUser && editingUser.name === user.name ? (
                    <>
                      <td className="px-6 py-4"><input type="text" value={editingUser.name} disabled className="p-1 border rounded w-full bg-gray-100"/></td>
                      <td className="px-6 py-4">
                        <select value={editingUser.role} onChange={e => setEditingUser({...editingUser, role: e.target.value as User['role']})} className="p-1 border rounded w-full mb-1">
                          {ROLES.map(role => <option key={role} value={role}>{role}</option>)}
                        </select>
                        {editingUser.role === 'Customer' && (
                          <select value={editingUser.customerId || ''} onChange={e => setEditingUser({...editingUser, customerId: Number(e.target.value)})} className="p-1 border rounded w-full text-xs mb-1">
                             <option value="">Link to Customer...</option>
                             {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        )}
                        {editingUser.role !== 'Customer' && editingUser.role !== 'Viewer' && (
                          <div className="mt-1.5 p-2 rounded bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
                            <div className="font-semibold text-slate-600">Account Email Permissions:</div>
                            <div className="flex items-center gap-3">
                              <label className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingUser.emailPermissions?.allowGmail ?? true}
                                  onChange={e => setEditingUser({
                                    ...editingUser,
                                    emailPermissions: {
                                      allowGmail: e.target.checked,
                                      allowOutlook: editingUser.emailPermissions?.allowOutlook ?? true,
                                      allowedDomains: editingUser.emailPermissions?.allowedDomains
                                    }
                                  })}
                                />
                                <span>Gmail</span>
                              </label>
                              <label className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingUser.emailPermissions?.allowOutlook ?? true}
                                  onChange={e => setEditingUser({
                                    ...editingUser,
                                    emailPermissions: {
                                      allowGmail: editingUser.emailPermissions?.allowGmail ?? true,
                                      allowOutlook: e.target.checked,
                                      allowedDomains: editingUser.emailPermissions?.allowedDomains
                                    }
                                  })}
                                />
                                <span>Outlook</span>
                              </label>
                            </div>
                            <input
                              type="text"
                              value={(editingUser.emailPermissions?.allowedDomains || []).join(', ')}
                              onChange={e => setEditingUser({
                                ...editingUser,
                                emailPermissions: {
                                  allowGmail: editingUser.emailPermissions?.allowGmail ?? true,
                                  allowOutlook: editingUser.emailPermissions?.allowOutlook ?? true,
                                  allowedDomains: e.target.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
                                }
                              })}
                              placeholder="Allowed domains (blank = any)"
                              className="p-1 border rounded w-full text-[11px] bg-white"
                            />
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <input type="text" value={editingUser.password || ''} onChange={e => setEditingUser({...editingUser, password: e.target.value})} className="p-1 border rounded w-full" placeholder="Password"/>
                      </td>
                      <td className="px-6 py-4 text-right space-x-2">
                        <button onClick={handleSave} className="text-green-600 hover:text-green-900">Save</button>
                        <button onClick={() => setEditingUser(null)} className="text-gray-600 hover:text-gray-900">Cancel</button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-6 py-4 font-medium">{user.name}</td>
                      <td className="px-6 py-4">
                        <div>{user.role}</div>
                        {user.role === 'Customer' && user.customerId && (
                            <div className="text-xs text-gray-500">{customers.find(c => c.id === user.customerId)?.name}</div>
                        )}
                        {user.role !== 'Customer' && user.role !== 'Viewer' && (
                          <div className="flex flex-wrap items-center gap-1 mt-1">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${(user.emailPermissions?.allowGmail ?? true) ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-slate-100 text-slate-400 line-through'}`}>
                              Gmail
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${(user.emailPermissions?.allowOutlook ?? true) ? 'bg-blue-50 text-blue-700 border border-blue-200' : 'bg-slate-100 text-slate-400 line-through'}`}>
                              Outlook
                            </span>
                            {user.emailPermissions?.allowedDomains && user.emailPermissions.allowedDomains.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-50 text-amber-800 border border-amber-200">
                                @{user.emailPermissions.allowedDomains.join(', @')}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4 text-gray-500 text-sm">
                        {user.password ? '••••••' : 'Not Set'}
                      </td>
                      <td className="px-6 py-4 text-right space-x-2">
                        <button onClick={() => handleEdit(user)} className="text-indigo-600 hover:text-indigo-900">Edit</button>
                        <button onClick={() => handleDelete(user.name)} disabled={user.name === currentUser.name} className="text-red-600 hover:text-red-900 disabled:opacity-50">Delete</button>
                      </td>
                    </>
                  )}
                </tr>
              ))}
              {editingUser && !users.some(u => u.name === editingUser.name) && (
                   <tr>
                      <td className="px-6 py-4">
                          {editingUser.role === 'Customer' ? (
                            <input 
                                type="text" 
                                value={editingUser.name || ''} 
                                onChange={e => setEditingUser({...editingUser, name: e.target.value})} 
                                placeholder="Enter Username (e.g. Email)"
                                className="p-1 border rounded w-full"
                            />
                          ) : (
                            <select value={editingUser.name || ''} onChange={e => setEditingUser({...editingUser, name: e.target.value as User['name']})} className="p-1 border rounded w-full">
                                <option value="">Select User Name</option>
                                {ALL_USER_NAMES.filter(name => !users.some(u => u.name === name)).map(name => (
                                    <option key={name} value={name}>{name}</option>
                                ))}
                            </select>
                          )}
                      </td>
                      <td className="px-6 py-4">
                        <select value={editingUser.role || ''} onChange={e => setEditingUser({...editingUser, role: e.target.value as User['role']})} className="p-1 border rounded w-full mb-1">
                          <option value="">Select Role</option>
                          {ROLES.map(role => <option key={role} value={role}>{role}</option>)}
                        </select>
                        {editingUser.role === 'Customer' && (
                          <select value={editingUser.customerId || ''} onChange={e => setEditingUser({...editingUser, customerId: Number(e.target.value)})} className="p-1 border rounded w-full text-xs mb-1">
                             <option value="">Link to Customer...</option>
                             {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        )}
                        {editingUser.role && editingUser.role !== 'Customer' && editingUser.role !== 'Viewer' && (
                          <div className="mt-1.5 p-2 rounded bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
                            <div className="font-semibold text-slate-600">Account Email Permissions:</div>
                            <div className="flex items-center gap-3">
                              <label className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingUser.emailPermissions?.allowGmail ?? true}
                                  onChange={e => setEditingUser({
                                    ...editingUser,
                                    emailPermissions: {
                                      allowGmail: e.target.checked,
                                      allowOutlook: editingUser.emailPermissions?.allowOutlook ?? true,
                                      allowedDomains: editingUser.emailPermissions?.allowedDomains
                                    }
                                  })}
                                />
                                <span>Gmail</span>
                              </label>
                              <label className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingUser.emailPermissions?.allowOutlook ?? true}
                                  onChange={e => setEditingUser({
                                    ...editingUser,
                                    emailPermissions: {
                                      allowGmail: editingUser.emailPermissions?.allowGmail ?? true,
                                      allowOutlook: e.target.checked,
                                      allowedDomains: editingUser.emailPermissions?.allowedDomains
                                    }
                                  })}
                                />
                                <span>Outlook</span>
                              </label>
                            </div>
                            <input
                              type="text"
                              value={(editingUser.emailPermissions?.allowedDomains || []).join(', ')}
                              onChange={e => setEditingUser({
                                ...editingUser,
                                emailPermissions: {
                                  allowGmail: editingUser.emailPermissions?.allowGmail ?? true,
                                  allowOutlook: editingUser.emailPermissions?.allowOutlook ?? true,
                                  allowedDomains: e.target.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
                                }
                              })}
                              placeholder="Allowed domains (blank = any)"
                              className="p-1 border rounded w-full text-[11px] bg-white"
                            />
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <input type="text" value={editingUser.password || ''} onChange={e => setEditingUser({...editingUser, password: e.target.value})} className="p-1 border rounded w-full" placeholder="Enter Password"/>
                      </td>
                      <td className="px-6 py-4 text-right space-x-2">
                        <button onClick={handleSave} className="text-green-600 hover:text-green-900">Save</button>
                        <button onClick={() => setEditingUser(null)} className="text-gray-600 hover:text-gray-900">Cancel</button>
                      </td>
                   </tr>
              )}
          </tbody>
        </table>
      </div>
    </div>
  );
};