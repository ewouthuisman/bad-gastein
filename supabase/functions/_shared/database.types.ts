export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.18';
  };
  public: {
    Tables: {
      app_config: {
        Row: {
          key: string;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          value: string;
        };
        Update: {
          key?: string;
          value?: string;
        };
        Relationships: [];
      };
      bar_visits: {
        Row: {
          ended_at: string | null;
          id: string;
          place_id: string;
          started_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          ended_at?: string | null;
          id?: string;
          place_id: string;
          started_at?: string;
          user_id?: string;
        };
        Update: {
          ended_at?: string | null;
          id?: string;
          place_id?: string;
          started_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bar_visits_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bar_visits_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      chat_messages: {
        Row: {
          action_id: string | null;
          content: string;
          created_at: string;
          id: string;
          role: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          action_id?: string | null;
          content: string;
          created_at?: string;
          id?: string;
          role: string;
          user_id?: string;
        };
        Update: {
          action_id?: string | null;
          content?: string;
          created_at?: string;
          id?: string;
          role?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'chat_messages_action_id_fkey';
            columns: ['action_id'];
            isOneToOne: false;
            referencedRelation: 'soipie_actions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'chat_messages_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      client_errors: {
        Row: {
          build: string | null;
          created_at: string;
          id: string;
          message: string;
          source: string;
          stack: string | null;
          url: string | null;
          user_agent: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          build?: string | null;
          created_at?: string;
          id?: string;
          message: string;
          source: string;
          stack?: string | null;
          url?: string | null;
          user_agent?: string | null;
          user_id?: string | null;
        };
        Update: {
          build?: string | null;
          created_at?: string;
          id?: string;
          message?: string;
          source?: string;
          stack?: string | null;
          url?: string | null;
          user_agent?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'client_errors_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      crazy88_participants: {
        Row: {
          submission_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          submission_id: string;
          user_id: string;
        };
        Update: {
          submission_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'crazy88_participants_submission_id_fkey';
            columns: ['submission_id'];
            isOneToOne: false;
            referencedRelation: 'crazy88_submissions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'crazy88_participants_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      crazy88_submissions: {
        Row: {
          ai_note: string | null;
          created_at: string;
          id: string;
          note: string | null;
          photo_path: string;
          review_note: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          submitted_by: string;
          task_id: number;
        };
        ComputedFields: never;
        Insert: {
          ai_note?: string | null;
          created_at?: string;
          id?: string;
          note?: string | null;
          photo_path: string;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          submitted_by?: string;
          task_id: number;
        };
        Update: {
          ai_note?: string | null;
          created_at?: string;
          id?: string;
          note?: string | null;
          photo_path?: string;
          review_note?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          submitted_by?: string;
          task_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'crazy88_submissions_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'crazy88_submissions_submitted_by_fkey';
            columns: ['submitted_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'crazy88_submissions_task_id_fkey';
            columns: ['task_id'];
            isOneToOne: false;
            referencedRelation: 'crazy88_tasks';
            referencedColumns: ['id'];
          },
        ];
      };
      crazy88_tasks: {
        Row: {
          id: number;
          kind: string;
          min_people: number;
          points: number;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          id: number;
          kind: string;
          min_people?: number;
          points: number;
          title: string;
        };
        Update: {
          id?: number;
          kind?: string;
          min_people?: number;
          points?: number;
          title?: string;
        };
        Relationships: [];
      };
      drinks: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'drinks_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      health_checks: {
        Row: {
          created_at: string;
          id: string;
          ok: boolean;
          results: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          ok: boolean;
          results: NonNullable<Json>;
        };
        Update: {
          created_at?: string;
          id?: string;
          ok?: boolean;
          results?: NonNullable<Json>;
        };
        Relationships: [];
      };
      house_info: {
        Row: {
          markdown: string;
          section: string;
          sort: number;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          markdown: string;
          section: string;
          sort?: number;
          title: string;
          updated_at?: string;
        };
        Update: {
          markdown?: string;
          section?: string;
          sort?: number;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      lift_status: {
        Row: {
          area: string | null;
          id: string;
          is_open: boolean;
          kind: string;
          name: string;
          position: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          area?: string | null;
          id: string;
          is_open: boolean;
          kind: string;
          name: string;
          position?: number;
          updated_at?: string;
        };
        Update: {
          area?: string | null;
          id?: string;
          is_open?: boolean;
          kind?: string;
          name?: string;
          position?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      llm_log: {
        Row: {
          created_at: string;
          error: string | null;
          finish: string | null;
          id: string;
          model: string | null;
          ms: number;
          ok: boolean;
          provider: string;
          source: string;
          status: number | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          error?: string | null;
          finish?: string | null;
          id?: string;
          model?: string | null;
          ms: number;
          ok: boolean;
          provider: string;
          source: string;
          status?: number | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          error?: string | null;
          finish?: string | null;
          id?: string;
          model?: string | null;
          ms?: number;
          ok?: boolean;
          provider?: string;
          source?: string;
          status?: number | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'llm_log_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      locations: {
        Row: {
          accuracy_m: number | null;
          lat: number;
          lng: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          accuracy_m?: number | null;
          lat: number;
          lng: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          accuracy_m?: number | null;
          lat?: number;
          lng?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'locations_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      nav_overrides: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          op: string;
          payload: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          op: string;
          payload: NonNullable<Json>;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          op?: string;
          payload?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: 'nav_overrides_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      pings: {
        Row: {
          created_at: string;
          id: string;
          sender: string;
          target: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          sender: string;
          target: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          sender?: string;
          target?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'pings_sender_fkey';
            columns: ['sender'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'pings_target_fkey';
            columns: ['target'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      places: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          kind: string;
          lat: number | null;
          lng: number | null;
          menu_text: string | null;
          menu_url: string | null;
          name: string;
          osm_id: string | null;
          website: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind: string;
          lat?: number | null;
          lng?: number | null;
          menu_text?: string | null;
          menu_url?: string | null;
          name: string;
          osm_id?: string | null;
          website?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: string;
          lat?: number | null;
          lng?: number | null;
          menu_text?: string | null;
          menu_url?: string | null;
          name?: string;
          osm_id?: string | null;
          website?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'places_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      poll_options: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          label: string;
          place_id: string | null;
          poll_id: string;
          value: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          label: string;
          place_id?: string | null;
          poll_id: string;
          value?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          label?: string;
          place_id?: string | null;
          poll_id?: string;
          value?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'poll_options_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'poll_options_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'poll_options_poll_id_fkey';
            columns: ['poll_id'];
            isOneToOne: false;
            referencedRelation: 'polls';
            referencedColumns: ['id'];
          },
        ];
      };
      polls: {
        Row: {
          created_at: string;
          day: string;
          decided_at: string | null;
          decided_by: string | null;
          decided_option_id: string | null;
          id: string;
          kind: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          day: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decided_option_id?: string | null;
          id?: string;
          kind: string;
        };
        Update: {
          created_at?: string;
          day?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decided_option_id?: string | null;
          id?: string;
          kind?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'polls_decided_by_fkey';
            columns: ['decided_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'polls_decided_option_fk';
            columns: ['decided_option_id'];
            isOneToOne: false;
            referencedRelation: 'poll_options';
            referencedColumns: ['id'];
          },
        ];
      };
      profiles: {
        Row: {
          color: string;
          created_at: string;
          display_name: string;
          id: string;
          max_difficulty: string;
          role: string;
        };
        ComputedFields: never;
        Insert: {
          color: string;
          created_at?: string;
          display_name: string;
          id: string;
          max_difficulty?: string;
          role?: string;
        };
        Update: {
          color?: string;
          created_at?: string;
          display_name?: string;
          id?: string;
          max_difficulty?: string;
          role?: string;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          p256dh: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          p256dh: string;
          user_id?: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          p256dh?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'push_subscriptions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      reminders: {
        Row: {
          created_at: string;
          created_by: string;
          due_at: string;
          id: string;
          recipients: string[] | null;
          sent_at: string | null;
          text: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          due_at: string;
          id?: string;
          recipients?: string[] | null;
          sent_at?: string | null;
          text: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          due_at?: string;
          id?: string;
          recipients?: string[] | null;
          sent_at?: string | null;
          text?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'reminders_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      soipen_comments: {
        Row: {
          created_at: string;
          scope: string;
          score: number;
          text: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          scope: string;
          score: number;
          text: string;
        };
        Update: {
          created_at?: string;
          scope?: string;
          score?: number;
          text?: string;
        };
        Relationships: [];
      };
      soipen_lines: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          pct: number;
          text: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          pct: number;
          text: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          pct?: number;
          text?: string;
        };
        Relationships: [];
      };
      soipie_actions: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          payload: NonNullable<Json>;
          resolved_at: string | null;
          result: string | null;
          status: string;
          summary: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          payload: NonNullable<Json>;
          resolved_at?: string | null;
          result?: string | null;
          status?: string;
          summary: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          payload?: NonNullable<Json>;
          resolved_at?: string | null;
          result?: string | null;
          status?: string;
          summary?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'soipie_actions_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      votes: {
        Row: {
          option_id: string;
          poll_id: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          option_id: string;
          poll_id: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          option_id?: string;
          poll_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'votes_option_id_fkey';
            columns: ['option_id'];
            isOneToOne: false;
            referencedRelation: 'poll_options';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'votes_poll_id_fkey';
            columns: ['poll_id'];
            isOneToOne: false;
            referencedRelation: 'polls';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'votes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      crazy88_review: {
        Args: { p_id: string; p_note?: string; p_status: string };
        Returns: undefined;
      };
      crazy88_submit: {
        Args: {
          p_note: string;
          p_people: string[];
          p_photo: string;
          p_task: number;
        };
        Returns: string;
      };
      decide_poll: {
        Args: { p_option: string; p_poll: string };
        Returns: undefined;
      };
      health_latest: { Args: Record<PropertyKey, never>; Returns: Json };
      health_snapshot: { Args: Record<PropertyKey, never>; Returns: Json };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
      poll_defaults: {
        Args: { p_kind: string };
        Returns: {
          label: string;
          value: string;
        }[];
      };
      poll_is_open: { Args: { p_poll: string }; Returns: boolean };
      reset_poll: { Args: { p_poll: string }; Returns: undefined };
      server_setting: { Args: { k: string }; Returns: string };
      stop_soipen_prewarm: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      undecide_poll: { Args: { p_poll: string }; Returns: undefined };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    keyof (DefaultSchema['Tables'] & DefaultSchema['Views']) | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
